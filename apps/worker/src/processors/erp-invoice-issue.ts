import {
  claimDueShipmentInvoices,
  whileHoldingShipmentInvoice,
  loadShipmentInvoiceWork,
  markShipmentInvoiceAttention,
  queueNewShipmentInvoices,
  queueOnBehalfInvoices,
  releaseNotesStoppedForBuyerDocument,
  requeueNotesAwaitingReseller,
  scheduleShipmentInvoiceRetry,
  type ShipmentInvoiceWork,
} from "@sellbridge/database/repositories";
import { isMarketplaceError, isRetryableError, type BuyerBilling } from "@sellbridge/marketplaces";
import { BLING_RECONNECT_MESSAGE, type BlingAppCredentials } from "@sellbridge/marketplaces/bling";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  invoiceStopReason,
  MAX_INVOICE_ATTEMPTS,
  MissingInvoiceDataError,
  nextInvoiceAttemptAt,
  type InvoiceStopReason,
} from "@sellbridge/shared/supplier-invoice";
import { supplierBlingClient, type ErpBlingDependencies } from "./erp-bling-client.ts";
import { advanceOnBehalfInvoice } from "./erp-invoice-on-behalf.ts";
import { advanceInvoice, InvoiceStopError } from "./erp-invoice-steps.ts";

export interface ErpInvoiceDependencies extends ErpBlingDependencies {
  /** The buyer's CPF or CNPJ from the sales channel; null when the channel gives none. */
  readonly readBuyerBilling: (work: ShipmentInvoiceWork) => Promise<BuyerBilling | null>;
  readonly now?: () => Date;
}

export interface ErpInvoiceSummary {
  queued: number;
  processed: number;
}

/** Notes taken per run; the job runs every few minutes and Bling allows 3 calls a second. */
const INVOICES_PER_RUN = 20;
/** A run that crashed leaves its notes to the next run after this long. */
const CLAIM_LEASE_IN_MS = 10 * 60_000;

const RECONNECT_PROBLEM = `O Bling foi desconectado. ${BLING_RECONNECT_MESSAGE} Depois, peça para tentar de novo.`;
const TOO_MANY_ATTEMPTS_PROBLEM =
  "O Bling não respondeu depois de várias tentativas. Confira se o Bling está no ar e tente de novo.";

/** What the supplier reads when a note stops before its next step. */
const STOP_PROBLEMS: Readonly<Record<InvoiceStopReason, string>> = {
  erp_disconnected: RECONNECT_PROBLEM,
  sale_not_going_ahead:
    "O pedido foi cancelado ou devolvido antes da nota sair. Nenhuma nota foi emitida para ele.",
  emission_off:
    "A nota pelo Bling foi desligada antes desta nota sair. Emita direto no Bling, ou ligue de novo e peça para tentar de novo.",
  missing_lines:
    "Um item desta entrega não foi encontrado no pedido. A nota não foi emitida para não sair incompleta: emita direto no Bling.",
};

function missingDataProblem(sku: string): string {
  return `Falta o NCM do produto ${sku}. Preencha em Produtos e peça para tentar de novo.`;
}

function refusalProblem(error: unknown): string {
  const issues: unknown = isMarketplaceError(error) ? Reflect.get(error.details, "issues") : null;
  if (Array.isArray(issues) && issues.length > 0) {
    return `O Bling recusou a nota: ${issues.map(String).join(" ")}`;
  }
  return "O Bling recusou a nota. Abra o pedido no Bling para ver o motivo, corrija e peça para tentar de novo.";
}

/** A stop of ours (missing data, wrong CFOP) rather than a failure of Bling or the channel. */
function isSupplierStop(error: unknown): boolean {
  return error instanceof InvoiceStopError || error instanceof MissingInvoiceDataError;
}

/** Whether the failure means the supplier's Bling connection is gone (refused refresh). */
function isLostConnection(error: unknown): boolean {
  return hasErrorCode(error, "CONFLICT") && error.userMessage === BLING_RECONNECT_MESSAGE;
}

/** The problem the supplier must act on after a failed step; null when a retry comes later. */
function attentionProblem(work: ShipmentInvoiceWork, error: unknown): string | null {
  if (error instanceof InvoiceStopError) {
    return error.problem;
  }
  if (error instanceof MissingInvoiceDataError) {
    return missingDataProblem(error.sku);
  }
  if (isLostConnection(error)) {
    return RECONNECT_PROBLEM;
  }
  if (!isRetryableError(error)) {
    return refusalProblem(error);
  }
  if (work.attempts + 1 >= MAX_INVOICE_ATTEMPTS) {
    return TOO_MANY_ATTEMPTS_PROBLEM;
  }
  return null;
}

/** Stops the note for the supplier, and tells support: the reseller's label may wait on it. */
async function markAttention(
  dependencies: ErpInvoiceDependencies,
  work: ShipmentInvoiceWork,
  problem: string,
): Promise<void> {
  logger.warn("erp.invoice_needs_attention", {
    invoiceId: work.id,
    supplierId: work.supplierId,
    kind: work.kind,
    reason: problem,
  });
  await markShipmentInvoiceAttention(dependencies.database, { invoiceId: work.id, problem });
}

/** What a failed step leaves: a stop the supplier must act on, or a retry later. */
async function recordFailure(
  dependencies: ErpInvoiceDependencies,
  work: ShipmentInvoiceWork,
  error: unknown,
): Promise<void> {
  const problem = attentionProblem(work, error);
  if (problem !== null) {
    await markAttention(dependencies, work, problem);
    return;
  }
  const attempts = work.attempts + 1;
  const now = dependencies.now?.() ?? new Date();
  await scheduleShipmentInvoiceRetry(dependencies.database, {
    invoiceId: work.id,
    attempts,
    retryAt: nextInvoiceAttemptAt(attempts, now),
  });
}

const CONNECTION_CHANGED_PROBLEM =
  "A conexão do Bling mudou depois que esta nota entrou na fila. Confira a nota na conta original antes de emitir outra.";

function invoiceConnectionEpoch(work: ShipmentInvoiceWork): Date | undefined {
  if (work.kind === "direct") {
    return undefined;
  }

  const connectedAt = work.erpConnectedAt;
  const firstNoteCreatedAt = work.onBehalf?.shipmentNote?.createdAt ?? work.createdAt;
  if (connectedAt === null || connectedAt > firstNoteCreatedAt) {
    throw new InvoiceStopError(CONNECTION_CHANGED_PROBLEM);
  }

  return connectedAt;
}

async function processOne(
  dependencies: ErpInvoiceDependencies & { blingCredentials: BlingAppCredentials },
  invoiceId: string,
): Promise<void> {
  const work = await loadShipmentInvoiceWork(dependencies.database, invoiceId);
  if (work === null) {
    return;
  }
  // The note may have waited up to an hour: the sale, the switch and the link are checked again.
  const stop = invoiceStopReason(work);
  if (stop !== null) {
    logger.warn("erp.invoice_stopped", {
      invoiceId,
      supplierId: work.supplierId,
      kind: work.kind,
      reason: stop,
    });
    const problem = STOP_PROBLEMS[stop];
    // A sale that did not go ahead needs no note: nothing for the supplier to fix.
    if (stop === "sale_not_going_ahead") {
      await markShipmentInvoiceAttention(dependencies.database, {
        invoiceId,
        problem,
        tellSupplier: false,
      });
      return;
    }
    await markAttention(dependencies, work, problem);
    return;
  }
  try {
    const epoch = invoiceConnectionEpoch(work);
    const client = supplierBlingClient(dependencies, work.supplierId, epoch);
    const advance = work.kind === "direct" ? advanceInvoice : advanceOnBehalfInvoice;
    await advance({ ...dependencies, client }, work);
  } catch (error) {
    logger.warn("erp.invoice_step_failed", {
      invoiceId,
      supplierId: work.supplierId,
      kind: work.kind,
      stopped: isSupplierStop(error),
      error,
    });
    await recordFailure(dependencies, work, error);
  }
}

/**
 * Issues, through each supplier's Bling, the NF-e of new parcels of suppliers who turned it on
 * (the direct note, or the two of venda à ordem), and follows the notes waiting for SEFAZ. Does
 * nothing while the Bling app keys are unset.
 */
export function createErpInvoiceProcessor(dependencies: ErpInvoiceDependencies) {
  return async function processErpInvoices(): Promise<ErpInvoiceSummary> {
    const credentials = dependencies.blingCredentials;
    if (credentials === null) {
      return { queued: 0, processed: 0 };
    }
    const queued =
      (await queueNewShipmentInvoices(dependencies.database)) +
      (await queueOnBehalfInvoices(dependencies.database)) +
      (await requeueNotesAwaitingReseller(dependencies.database)) +
      (await releaseNotesStoppedForBuyerDocument(dependencies.database));
    const now = dependencies.now?.() ?? new Date();
    const ids = await claimDueShipmentInvoices(dependencies.database, {
      now,
      limit: INVOICES_PER_RUN,
      leaseMilliseconds: CLAIM_LEASE_IN_MS,
    });
    // One at a time: a supplier's Bling quota is per account, and most runs carry a few notes.
    for (const invoiceId of ids) {
      const held = await whileHoldingShipmentInvoice(dependencies.database, invoiceId, async () =>
        processOne({ ...dependencies, blingCredentials: credentials }, invoiceId),
      );
      if (!held) {
        logger.info("erp.invoice_held_by_another_run", { invoiceId });
      }
    }
    return { queued, processed: ids.length };
  };
}
