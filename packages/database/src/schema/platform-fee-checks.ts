import { sql } from "drizzle-orm";
import { check, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { PlatformFeeVerdict } from "@sellbridge/shared/platform-fee-check";
import { shipmentPayments } from "./payments.ts";

/**
 * The 4% check ("Conferência da taxa"): what the hourly job last found about SellBridge's share
 * of one paid Asaas parcel, read from the splits Asaas lists for SellBridge's wallet. A parcel the
 * job has not reached yet has no row.
 */
export const platformFeeChecks = pgTable(
  "platform_fee_checks",
  {
    shipmentPaymentId: uuid()
      .primaryKey()
      .references(() => shipmentPayments.id, { onDelete: "cascade" }),
    verdict: text().$type<PlatformFeeVerdict>().notNull(),
    /** SellBridge's split on the charge, as Asaas listed it; null when Asaas lists none. */
    asaasSplitId: text(),
    splitStatus: text(),
    splitCancellationReason: text(),
    /** What the split carries, in cents. */
    receivedFeeCents: integer(),
    /** When Asaas credited the split; null until then. */
    splitCreditDate: date({ mode: "string" }),
    /** When the job found the row as it is now: it is only written when something changed. */
    foundAt: timestamp({ withTimezone: true }).notNull(),
    /** When the current verdict went to the Problemas page; null while the verdict is fine. */
    flaggedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check(
      "platform_fee_checks_verdict_check",
      sql`${table.verdict} in ('received','awaiting','no_fee','returned','missing','lower','cash','cancelled','blocked','refunded_unrecorded','unknown')`,
    ),
    check(
      "platform_fee_checks_received_check",
      sql`${table.receivedFeeCents} is null or ${table.receivedFeeCents} >= 0`,
    ),
  ],
);
