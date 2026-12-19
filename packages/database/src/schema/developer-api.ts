import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { suppliers } from "./suppliers.ts";
import { storeConnections } from "./stores.ts";
import type { StoreSetupPlan } from "@sellbridge/shared/developer-api";

/**
 * Keys the SellBridge developers use to read data across every organization from other
 * projects. Separate from `api_keys` (one organization each) on purpose: only accounts listed in
 * `DEVELOPER_EMAILS` may create them. Only the SHA-256 of the secret is stored.
 */
export const developerApiKeys = pgTable(
  "developer_api_keys",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    prefix: text().notNull(),
    secretHash: text().notNull(),
    scopes: text().array().notNull(),
    createdByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastUsedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("developer_api_keys_secret_hash_idx").on(table.secretHash),
    index("developer_api_keys_creator_idx").on(table.createdByUserId, table.createdAt),
  ],
);

/** Requests per developer key and fixed one-minute window, pruned as new windows open. */
export const developerApiRateLimits = pgTable(
  "developer_api_rate_limits",
  {
    keyId: uuid()
      .notNull()
      .references(() => developerApiKeys.id, { onDelete: "cascade" }),
    windowStart: timestamp({ withTimezone: true }).notNull(),
    requests: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.keyId, table.windowStart] })],
);

/**
 * Every call made with a developer key: which operation, on which organization and record, and
 * whether buyer personal data went out. Never the query string, the key or any returned data.
 * The trail outlives the key and its creator: the key id turns null and the prefix stays.
 */
export const developerApiRequests = pgTable(
  "developer_api_requests",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    keyId: uuid().references(() => developerApiKeys.id, { onDelete: "set null" }),
    keyPrefix: text().notNull(),
    operation: text().notNull(),
    status: integer().notNull(),
    durationMilliseconds: integer().notNull(),
    /** No foreign key on purpose: the trail stays after the organization is deleted. */
    organizationId: text(),
    /** The order, ticket, listing, product or supplier id named in the path, when any. */
    resourceId: text(),
    personalData: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("developer_api_requests_key_idx").on(table.keyId, table.createdAt),
    index("developer_api_requests_organization_idx").on(table.organizationId, table.createdAt),
  ],
);

/**
 * A one-time link another project hands a person to continue in SellBridge with a supplier and
 * products already chosen. The URL carries only a random token, stored as its SHA-256. The first
 * click spends the token and hands the browser a choice secret (stored as its SHA-256 too); the
 * first signed-in account to show that secret claims the choice, and no one else can afterwards.
 */
export const developerEntryLinks = pgTable(
  "developer_entry_links",
  {
    id: uuid().primaryKey().defaultRandom(),
    tokenHash: text().notNull(),
    keyId: uuid()
      .notNull()
      .references(() => developerApiKeys.id, { onDelete: "cascade" }),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    productIds: uuid().array().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    choiceHash: text(),
    claimedAt: timestamp({ withTimezone: true }),
    claimedByUserId: text().references(() => user.id, { onDelete: "set null" }),
    claimedTenantId: text().references(() => organization.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("developer_entry_links_token_hash_idx").on(table.tokenHash),
    uniqueIndex("developer_entry_links_choice_hash_idx").on(table.choiceHash),
    index("developer_entry_links_key_idx").on(table.keyId, table.createdAt),
  ],
);

export interface StoreSetupPublication {
  productId: string;
  listingIds: string[];
  targetIds: string[];
}

export const developerStoreSetups = pgTable(
  "developer_store_setups",
  {
    id: uuid().primaryKey().defaultRandom(),
    approvalToken: uuid().notNull().defaultRandom(),
    keyId: uuid()
      .notNull()
      .references(() => developerApiKeys.id, { onDelete: "cascade" }),
    idempotencyKey: text().notNull(),
    fingerprint: text().notNull(),
    plan: jsonb().$type<StoreSetupPlan>().notNull(),
    tenantId: text().references(() => organization.id, { onDelete: "cascade" }),
    storeId: uuid().references(() => storeConnections.id, { onDelete: "set null" }),
    approvedBy: text().references(() => user.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }),
    publications: jsonb().$type<StoreSetupPublication[]>(),
    profileState: text({ enum: ["queued", "completed", "failed"] }),
    profileError: text(),
    profileAttempts: integer().notNull().default(0),
    profileRetryAt: timestamp({ withTimezone: true }),
    /** The Shopee shop discount of `plan.promotion`, created once the products are live. */
    discountState: text({ enum: ["queued", "completed", "failed"] }),
    discountError: text(),
    discountAttempts: integer().notNull().default(0),
    discountRetryAt: timestamp({ withTimezone: true }),
    /** Saved right after Shopee creates it, so a retry adds items instead of a second discount. */
    discountId: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** "automatic": published with no approval page, under the partner publish authorization. */
    mode: text({ enum: ["approval", "automatic"] })
      .notNull()
      .default("approval"),
    /** Products left out at creation because the supplier had no stock. */
    skippedProductIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Products whose partner event (published or failed) was already enqueued. */
    notifiedProductIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** When the final partner event of an automatic setup was enqueued. */
    finishedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("developer_store_setups_key_request_idx").on(table.keyId, table.idempotencyKey),
    uniqueIndex("developer_store_setups_approval_idx").on(table.approvalToken),
    index("developer_store_setups_profile_idx").on(table.profileState, table.profileRetryAt),
    index("developer_store_setups_discount_idx").on(table.discountState, table.discountRetryAt),
    index("developer_store_setups_running_idx").on(table.mode, table.finishedAt),
  ],
);
