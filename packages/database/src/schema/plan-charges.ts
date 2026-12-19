import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * The resellers' plan charges on SellBridge's own Asaas account (monthly fees and upgrade
 * differences), as the hourly job last read them: what the plans brought in, for the team's
 * revenue page. Asaas stays the source; nothing here decides a reseller's access.
 */
export const planCharges = pgTable(
  "plan_charges",
  {
    /** The Asaas charge (`pay_...`). */
    chargeId: text().primaryKey(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text().notNull(),
    valueCents: integer().notNull(),
    /** What reached SellBridge's account once Asaas kept its part; null on charges read before it was kept. */
    netValueCents: integer(),
    dueDate: date({ mode: "string" }).notNull(),
    /** The day it was paid; null while unpaid or once given back. */
    paidOn: date({ mode: "string" }),
    readAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index("plan_charges_paid_on_idx").on(table.paidOn),
    check("plan_charges_value_check", sql`${table.valueCents} >= 0`),
    check("plan_charges_net_value_check", sql`${table.netValueCents} >= 0`),
  ],
);
