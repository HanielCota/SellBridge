import {
  RESELLER_REGISTRATION_MISSING_PROBLEM,
  type ResellerRegistration,
} from "@sellbridge/shared/supplier-invoice";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { orderShipments, shipmentInvoices, tenantProfile } from "../schema/index.ts";

const UNREGISTERED: ResellerRegistration = { fullName: null, cpf: null, address: null };

/** The reseller's registration, which the supplier's note is made out to. */
export async function loadInvoiceReseller(
  database: Database,
  tenantId: string,
): Promise<ResellerRegistration> {
  const [row] = await database
    .select({
      fullName: tenantProfile.fullName,
      cpf: tenantProfile.cpf,
      address: tenantProfile.billingAddress,
    })
    .from(tenantProfile)
    .where(eq(tenantProfile.tenantId, tenantId));
  return row ?? UNREGISTERED;
}

// The whitespace JavaScript's trim() removes. The name test must match `resellerInvoiceRecipient`
// exactly, or a name of only such characters would be sent back and stop again on every run.
const NAME_HAS_TEXT_PATTERN = "[^\t\n\v\f\r    -     　﻿]";

// The same test as `resellerInvoiceRecipient`, so a note sent back does not stop again.
const resellerRegistered = sql`exists (
  select 1 from ${orderShipments}
  join ${tenantProfile} on ${tenantProfile.tenantId} = ${orderShipments.tenantId}
  where ${orderShipments.id} = ${shipmentInvoices.shipmentId}
    and ${tenantProfile.fullName} ~ ${NAME_HAS_TEXT_PATTERN}
    and length(regexp_replace(${tenantProfile.cpf}, '\\D', '', 'g')) = 11
    and ${tenantProfile.billingAddress} is not null
)`;

/**
 * Sends back to the job the direct notes that waited for the reseller's registration, once its
 * name, CPF and address are all there, whatever screen saved them. Returns how many went back.
 */
export async function requeueNotesAwaitingReseller(database: Database): Promise<number> {
  const requeued = await database
    .update(shipmentInvoices)
    .set({ status: "queued", problem: null, attempts: 0, nextAttemptAt: new Date() })
    .where(
      and(
        eq(shipmentInvoices.kind, "direct"),
        eq(shipmentInvoices.status, "attention"),
        // The stop is told apart by its text, which the job saved as the note's problem.
        eq(shipmentInvoices.problem, RESELLER_REGISTRATION_MISSING_PROBLEM),
        resellerRegistered,
      ),
    )
    .returning({ id: shipmentInvoices.id });
  return requeued.length;
}

// What the job says when the buyer's CPF is missing, which only venda à ordem still needs. A
// direct note stopped with them too before it went to the reseller (15/12/2026), and a worker
// still on the old code may write them while the new one is being deployed.
export const BUYER_DOCUMENT_NOT_GIVEN_PROBLEM =
  "O canal de venda não informou o CPF ou CNPJ do comprador. Emita esta nota direto no Bling.";
export const BUYER_DOCUMENT_UNREADABLE_PROBLEM =
  "Não deu para ler o CPF ou CNPJ do comprador no canal de venda. Confira se a loja do revendedor está conectada e peça para tentar de novo.";

function stoppedDirectNote(problem: string) {
  return and(
    eq(shipmentInvoices.kind, "direct"),
    eq(shipmentInvoices.status, "attention"),
    eq(shipmentInvoices.problem, problem),
  );
}

/**
 * Sends back to the job the direct notes stopped for the buyer's missing CPF, which the note no
 * longer needs. Before issuing, the job looks in the supplier's ERP for a note of the order the
 * supplier may have issued by hand (decision of 16/12/2026). Returns how many went back.
 */
export async function releaseNotesStoppedForBuyerDocument(database: Database): Promise<number> {
  const requeued = await database
    .update(shipmentInvoices)
    .set({
      status: "queued",
      problem: null,
      attempts: 0,
      nextAttemptAt: new Date(),
      checkErpBeforeIssuing: true,
    })
    .where(
      or(
        stoppedDirectNote(BUYER_DOCUMENT_NOT_GIVEN_PROBLEM),
        stoppedDirectNote(BUYER_DOCUMENT_UNREADABLE_PROBLEM),
      ),
    )
    .returning({ id: shipmentInvoices.id });
  return requeued.length;
}

/**
 * Whether another of this supplier's notes already follows this ERP note, so one note issued by
 * hand never stands for two orders.
 */
export async function isErpInvoiceTakenByAnotherNote(
  database: DatabaseExecutor,
  input: { supplierId: string; erpInvoiceId: number; exceptInvoiceId: string },
): Promise<boolean> {
  const [taken] = await database
    .select({ id: shipmentInvoices.id })
    .from(shipmentInvoices)
    .where(
      and(
        eq(shipmentInvoices.supplierId, input.supplierId),
        eq(shipmentInvoices.erpInvoiceId, input.erpInvoiceId),
        ne(shipmentInvoices.id, input.exceptInvoiceId),
      ),
    )
    .limit(1);
  return taken !== undefined;
}

/** Reserves a hand-issued note before another parcel of the same supplier can follow it. */
export async function claimHandIssuedErpInvoice(
  database: Database,
  input: { supplierId: string; invoiceId: string; erpInvoiceId: number; checkAt: Date },
): Promise<boolean> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext('hand-issued-erp-invoice'), hashtext(${`${input.supplierId}:${input.erpInvoiceId}`}))`,
    );
    if (
      await isErpInvoiceTakenByAnotherNote(transaction, {
        supplierId: input.supplierId,
        erpInvoiceId: input.erpInvoiceId,
        exceptInvoiceId: input.invoiceId,
      })
    ) {
      return false;
    }
    const [claimed] = await transaction
      .update(shipmentInvoices)
      .set({ erpInvoiceId: input.erpInvoiceId, status: "sent", nextAttemptAt: input.checkAt })
      .where(
        and(
          eq(shipmentInvoices.id, input.invoiceId),
          eq(shipmentInvoices.supplierId, input.supplierId),
          isNull(shipmentInvoices.erpInvoiceId),
        ),
      )
      .returning({ id: shipmentInvoices.id });
    return claimed !== undefined;
  });
}
