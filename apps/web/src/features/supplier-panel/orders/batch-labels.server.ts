import {
  recordLabelsPrinted,
  recordLabelsWaiting,
  supplierLabelShipments,
} from "@sellbridge/database/repositories";
import {
  hasMarketplaceCause,
  LABEL_NOT_READY_CAUSE,
  PICKUP_CONFIRMATION_CAUSE,
} from "@sellbridge/marketplaces";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { MANUAL_SALE_LABEL } from "@sellbridge/shared/supplier-order-labels";
import type { BatchLabelsInput } from "@sellbridge/shared/supplier-panel-orders-schema";
import { keepLabelRecord } from "@/features/fulfillment/label-records.server";
import {
  openResellerLabels,
  recordResellerLabelsPrinted,
} from "@/features/fulfillment/reseller-label.server";
import { withoutSenderAddress } from "@/features/fulfillment/shopee-pickup";
import {
  type BatchLabelAsk,
  loadMarketplaceLabels,
  type StoreLabelBatch,
} from "@/features/fulfillment/marketplace.server";
import { database } from "@/lib/server/database";
import {
  type BatchLabelsReport,
  type LabelCandidate,
  type LabelFile,
  type LabelItemResult,
  planLabelBatch,
} from "./batch-labels";

const UNEXPECTED_FAILURE = "Não foi possível gerar a etiqueta. Tente de novo.";
const PICKUP_TO_CONFIRM =
  "A transportadora busca este pacote: abra o pedido para confirmar a coleta e imprimir a etiqueta.";

/** The reason shown for a refused label; errors that are not the app's own are logged. */
function refusalReason(supplierId: string, error: unknown): string {
  if (hasMarketplaceCause(error, PICKUP_CONFIRMATION_CAUSE)) {
    return PICKUP_TO_CONFIRM;
  }
  if (isAppError(error)) {
    return error.userMessage;
  }
  logger.error("supplier_panel.batch_label_failed", { supplierId, error });
  return UNEXPECTED_FAILURE;
}

/**
 * Each refused label with the reason the supplier saw, one Problemas row per parcel: the batch
 * line only counts them, and support could not tell why a parcel never got its label. Left out: a
 * label Shopee is still preparing (it comes out on its own), a pickup the supplier only has to
 * confirm, and an id that is not one of the supplier's parcels.
 */
function reportRefusedLabels(
  supplierId: string,
  candidates: readonly LabelCandidate[],
  results: readonly LabelItemResult[],
) {
  const ownParcels = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  for (const result of results) {
    if (result.printed || result.stillPreparing === true) {
      continue;
    }
    const parcel = ownParcels.get(result.shipmentId);
    if (result.reason === PICKUP_TO_CONFIRM || parcel === undefined) {
      continue;
    }
    logger.warn("supplier_panel.label_refused", {
      supplierId,
      tenantId: parcel.tenantId,
      orderId: parcel.orderId,
      shipmentId: result.shipmentId,
      problemKey: result.shipmentId,
      reason: withoutSenderAddress(result.reason),
    });
  }
}

/** Keeps what the marketplace said of each order: label emitted, or not released yet. */
async function recordBatch(
  batch: StoreLabelBatch,
  shipmentOf: (orderId: string) => string,
): Promise<void> {
  const notReady = batch.refused
    .filter((item) => hasMarketplaceCause(item.error, LABEL_NOT_READY_CAUSE))
    .map((item) => item.orderId);
  const printed = batch.printed.map((label) => ({
    orderId: label.orderId,
    supplierShipmentId: shipmentOf(label.orderId),
    marketplaceShipmentId: label.shipmentId,
    trackingCode: label.trackingNumber,
  }));
  await Promise.all([
    keepLabelRecord(async () => await recordLabelsPrinted(database, printed)),
    keepLabelRecord(async () => await recordLabelsWaiting(database, notReady)),
  ]);
}

/** One reseller store's labels: its file, each parcel's result, and the label records kept. */
async function printStoreLabels(
  supplierId: string,
  group: readonly LabelCandidate[],
  ask: BatchLabelAsk,
): Promise<{ files: LabelFile[]; results: LabelItemResult[] }> {
  const [first] = group;
  if (first === undefined) {
    return { files: [], results: [] };
  }
  const shipmentIdByOrder = new Map(group.map((candidate) => [candidate.orderId, candidate.id]));
  // The batch answers for the orders of this group only: any other id is a bug, never skipped.
  const shipmentOf = (orderId: string) => {
    const shipmentId = shipmentIdByOrder.get(orderId);
    if (shipmentId === undefined) {
      throw new Error(`Label batch answered for an order outside the group: ${orderId}`);
    }
    return shipmentId;
  };
  try {
    const batch = await loadMarketplaceLabels(
      first.tenantId,
      group.map((candidate) => candidate.orderId),
      ask,
    );
    await recordBatch(batch, shipmentOf);
    const results: LabelItemResult[] = [
      ...batch.printed.map((label) => ({
        shipmentId: shipmentOf(label.orderId),
        printed: true as const,
      })),
      ...batch.refused.map((item) => ({
        shipmentId: shipmentOf(item.orderId),
        printed: false as const,
        reason: refusalReason(supplierId, item.error),
        stillPreparing:
          first.marketplace === "shopee" && hasMarketplaceCause(item.error, LABEL_NOT_READY_CAUSE),
      })),
    ];
    const files = batch.files.map((file) => ({
      storeName: first.shopName,
      carrier: file.carrier,
      labelCount: file.labelCount,
      format: file.format,
      contentBase64: Buffer.from(file.bytes).toString("base64"),
      sentForOrder: null,
    }));
    return { files, results };
  } catch (error) {
    const reason = refusalReason(supplierId, error);
    return {
      files: [],
      results: group.map((candidate) => ({ shipmentId: candidate.id, printed: false, reason })),
    };
  }
}

/** The files the resellers sent for sales typed by hand: one per order, each checked as theirs. */
async function printSentLabels(
  supplierId: string,
  parcels: readonly LabelCandidate[],
): Promise<{ files: LabelFile[]; results: LabelItemResult[] }> {
  try {
    const labels = await openResellerLabels(
      { supplierId },
      parcels.map((parcel) => parcel.id),
    );
    await recordResellerLabelsPrinted(labels);
    const byParcel = new Map(labels.map((label) => [label.shipmentId, label]));
    const files = parcels.flatMap((parcel): LabelFile[] => {
      const label = byParcel.get(parcel.id);
      return label === undefined
        ? []
        : [
            {
              storeName: parcel.shopName,
              carrier: null,
              labelCount: 1,
              format: label.format,
              contentBase64: Buffer.from(label.bytes).toString("base64"),
              sentForOrder: label.externalOrderId,
            },
          ];
    });
    const results = parcels.map(({ id }): LabelItemResult =>
      byParcel.has(id)
        ? { shipmentId: id, printed: true }
        : { shipmentId: id, printed: false, reason: MANUAL_SALE_LABEL.description },
    );
    return { files, results };
  } catch (error) {
    const reason = refusalReason(supplierId, error);
    return {
      files: [],
      results: parcels.map(({ id }) => ({ shipmentId: id, printed: false, reason })),
    };
  }
}

/**
 * The labels of the selected parcels in the format asked for, one file per reseller
 * store (each store has its own marketplace account), and per carrier for Shopee; a sale typed by
 * hand brings the reseller's own file. Every label is recorded, so the list shows it printed.
 */
export async function printSupplierLabels(input: BatchLabelsInput): Promise<BatchLabelsReport> {
  const candidates = await supplierLabelShipments(database, input.supplierId, input.shipmentIds);
  const plan = planLabelBatch(input.shipmentIds, candidates, input.format);
  const ask = { format: input.format, renewDocument: input.renewDocument };
  // One store after the other: each one is a run of marketplace calls of its own.
  const files: LabelFile[] = [];
  const results: LabelItemResult[] = [...plan.refused];
  if (plan.sent.length > 0) {
    const sent = await printSentLabels(input.supplierId, plan.sent);
    results.push(...sent.results);
    files.push(...sent.files);
  }
  for (const group of plan.stores) {
    const store = await printStoreLabels(input.supplierId, group, ask);
    results.push(...store.results);
    files.push(...store.files);
  }
  reportRefusedLabels(input.supplierId, candidates, results);
  const printedCount = results.filter((result) => result.printed).length;
  logger.info("supplier_panel.batch_labels", {
    supplierId: input.supplierId,
    format: input.format,
    printed: printedCount,
    failed: results.length - printedCount,
  });
  return { files, results, printedCount, failedCount: results.length - printedCount };
}
