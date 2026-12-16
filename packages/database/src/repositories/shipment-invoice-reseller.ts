import {
  RESELLER_REGISTRATION_MISSING_PROBLEM,
  type ResellerRegistration,
} from "@sellbridge/shared/supplier-invoice";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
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
