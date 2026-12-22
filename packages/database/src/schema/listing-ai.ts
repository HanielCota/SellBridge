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
import { organization } from "./auth.ts";
import { marketplaceEnum } from "./enums.ts";
import { listingFamilies } from "./listings.ts";
import { supplierProducts } from "./suppliers.ts";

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

/**
 * Photos and descriptions a reseller asked the AI for on the publish screen, before publishing.
 * One row per paid attempt; a failed row frees its attempt number. Attempt 0 is the automatic run
 * the screen starts by itself, outside the three the reseller has.
 */
export const listingAiDrafts = pgTable(
  "listing_ai_drafts",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    supplierProductId: uuid()
      .notNull()
      .references(() => supplierProducts.id, { onDelete: "cascade" }),
    kind: text({ enum: ["photo", "description", "title"] }).notNull(),
    // Keep generation costs after a family is removed. An orphan cannot name another family.
    familyId: uuid().references(() => listingFamilies.id, { onDelete: "set null" }),
    /**
     * Position of the supplier photo this one recreates (0 = cover); 0 for the description; for a
     * title, 0 is the product title and 1 the name of the colour/size group it is published in.
     */
    photoPosition: integer().notNull(),
    attempt: integer().notNull(),
    status: text({ enum: ["pending", "ready", "failed"] })
      .notNull()
      .default("pending"),
    failureReason: text({
      enum: [
        "source_unavailable",
        "generation_failed",
        "unsupported_claims",
        "not_configured",
        "out_of_credit",
        "rate_limited",
      ],
    }),
    sourceImageUrl: text(),
    description: text(),
    /** The title the AI wrote (kind "title"). */
    title: text(),
    image: bytea(),
    imageMimeType: text(),
    /** 64-bit difference hash of an accepted cover, so no other reseller gets one like it. */
    coverFingerprint: text(),
    model: text().notNull(),
    inputTokens: integer(),
    textOutputTokens: integer(),
    imageOutputTokens: integer(),
    costUsdNanos: bigint({ mode: "number" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("listing_ai_draft_attempt_idx")
      .on(table.tenantId, table.supplierProductId, table.kind, table.photoPosition, table.attempt)
      .where(
        sql`${table.status} <> 'failed' and ${table.familyId} is null and not (${table.kind} = 'title' and ${table.photoPosition} = 1)`,
      ),
    uniqueIndex("listing_ai_draft_family_attempt_idx")
      .on(table.familyId, table.attempt)
      .where(sql`${table.status} <> 'failed' and ${table.familyId} is not null`),
    index("listing_ai_draft_family_idx").on(table.familyId),
    index("listing_ai_draft_product_idx").on(table.tenantId, table.supplierProductId),
    index("listing_ai_draft_created_idx").on(table.createdAt),
    index("listing_ai_draft_fingerprint_idx")
      .on(table.supplierProductId, table.createdAt)
      .where(sql`${table.coverFingerprint} is not null`),
    check("listing_ai_draft_fingerprint_check", sql`${table.coverFingerprint} ~ '^[0-9a-f]{16}$'`),
    check("listing_ai_draft_attempt_check", sql`${table.attempt} between 0 and 3`),
    check("listing_ai_draft_kind_check", sql`${table.kind} in ('photo', 'description', 'title')`),
    check("listing_ai_draft_status_check", sql`${table.status} in ('pending', 'ready', 'failed')`),
    check(
      "listing_ai_draft_family_check",
      sql`${table.familyId} is null or (${table.kind} = 'title' and ${table.photoPosition} = 1)`,
    ),
    check("listing_ai_draft_position_check", sql`${table.photoPosition} between 0 and 19`),
  ],
);
