import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { marketplaceEnum } from "./enums.ts";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Each reservation represents at most one paid provider request. */
export const listingAiGenerations = pgTable(
  "listing_ai_generations",
  {
    id: uuid().primaryKey().defaultRandom(),
    // Keep cost history after a shop or listing is removed.
    storeId: uuid().notNull(),
    storeName: text().notNull(),
    marketplace: marketplaceEnum().notNull(),
    publicationId: uuid().notNull(),
    sourceHash: text().notNull(),
    step: integer().notNull(),
    model: text().notNull(),
    description: text(),
    image: bytea(),
    imageMimeType: text(),
    inputTokens: integer(),
    textOutputTokens: integer(),
    imageOutputTokens: integer(),
    costUsdNanos: bigint({ mode: "number" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("listing_ai_generation_step_idx").on(
      table.storeId,
      table.publicationId,
      table.sourceHash,
      table.step,
    ),
    index("listing_ai_generation_created_idx").on(table.createdAt),
    check("listing_ai_generation_step_check", sql`${table.step} between 0 and 3`),
  ],
);
