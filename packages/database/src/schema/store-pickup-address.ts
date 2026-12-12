import { foreignKey, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { storePickupAddressResultEnum } from "./enums.ts";
import { storeConnections } from "./stores.ts";
import { suppliers } from "./suppliers.ts";

/**
 * The last check of whether a store's marketplace picks up at and returns to its supplier's
 * address. Only the verdict is kept: the shop's addresses are read, compared and dropped.
 */
export const storePickupAddressChecks = pgTable(
  "store_pickup_address_checks",
  {
    storeConnectionId: uuid().primaryKey(),
    result: storePickupAddressResultEnum().notNull(),
    /** The one supplier the store sold when it was checked; null with several or none. */
    supplierId: uuid().references(() => suppliers.id, { onDelete: "set null" }),
    /** When the marketplace was last asked, whether it answered or not. */
    checkedAt: timestamp({ withTimezone: true }).notNull(),
    /** When SellBridge itself made the supplier's address the pickup and return address. */
    appliedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // Named by hand: the generated name passes the 63 characters Postgres keeps.
    foreignKey({
      name: "store_pickup_address_checks_store_connection_fk",
      columns: [table.storeConnectionId],
      foreignColumns: [storeConnections.id],
    }).onDelete("cascade"),
  ],
);
