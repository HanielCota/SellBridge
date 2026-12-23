import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { orderShipments } from "./fulfillment.ts";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/**
 * The label file the reseller sent for a sale typed by hand, one per parcel. It carries the
 * buyer's name and address: the bytes are encrypted, and they go with the parcel or when the
 * worker's sweep finds it finished. In the database because the worker has no uploads disk.
 */
export const shipmentLabelFiles = pgTable(
  "shipment_label_files",
  {
    shipmentId: uuid()
      .primaryKey()
      .references(() => orderShipments.id, { onDelete: "cascade" }),
    format: text().$type<LabelFormat>().notNull(),
    contentEnc: bytea().notNull(),
    sizeBytes: integer().notNull(),
    /** Set when the reseller sent another file over the first one. */
    replacedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("shipment_label_files_created_idx").on(table.createdAt),
    check("shipment_label_files_format_check", sql`${table.format} in ('pdf','zpl')`),
    check("shipment_label_files_size_check", sql`${table.sizeBytes} between 1 and 5242880`),
  ],
);
