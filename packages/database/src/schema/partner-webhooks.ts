import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { developerApiKeys } from "./developer-api.ts";
import { storeConnections } from "./stores.ts";

/**
 * Where a partner (Loja Pronta) receives the signed events of the automatic flow: one address
 * per developer key. The signing secret is stored encrypted with the marketplace token cipher.
 */
export const partnerWebhookEndpoints = pgTable(
  "partner_webhook_endpoints",
  {
    id: uuid().primaryKey().defaultRandom(),
    developerApiKeyId: uuid().notNull(),
    url: text().notNull(),
    secretEnc: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("partner_webhook_endpoints_key_idx").on(table.developerApiKeyId),
    // Named by hand: the generated name passes the 63 characters Postgres keeps.
    foreignKey({
      name: "partner_webhook_endpoints_key_fk",
      columns: [table.developerApiKeyId],
      foreignColumns: [developerApiKeys.id],
    }).onDelete("cascade"),
  ],
);

export const PARTNER_DELIVERY_STATUSES = ["pending", "delivered", "failed"] as const;
export type PartnerDeliveryStatus = (typeof PARTNER_DELIVERY_STATUSES)[number];

/**
 * The outbox of partner events: written in the same transaction as the change and sent by the
 * worker. The row id is the event id the partner deduplicates on.
 */
export const partnerWebhookDeliveries = pgTable(
  "partner_webhook_deliveries",
  {
    id: uuid().primaryKey().defaultRandom(),
    endpointId: uuid().notNull(),
    type: text().notNull(),
    subject: text().notNull(),
    organizationId: text().references(() => organization.id, { onDelete: "set null" }),
    data: jsonb().$type<Record<string, unknown>>().notNull(),
    status: text({ enum: PARTNER_DELIVERY_STATUSES }).notNull().default("pending"),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    leaseUntil: timestamp({ withTimezone: true }),
    lastStatusCode: integer(),
    lastError: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    deliveredAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("partner_webhook_deliveries_due_idx").on(table.status, table.nextAttemptAt),
    index("partner_webhook_deliveries_endpoint_idx").on(table.endpointId),
    index("partner_webhook_deliveries_organization_idx").on(table.organizationId),
    foreignKey({
      name: "partner_webhook_deliveries_endpoint_fk",
      columns: [table.endpointId],
      foreignColumns: [partnerWebhookEndpoints.id],
    }).onDelete("cascade"),
  ],
);

export const PARTNER_CONNECTION_STATUSES = ["pending", "connected", "failed"] as const;
export type PartnerConnectionStatus = (typeof PARTNER_CONNECTION_STATUSES)[number];

export const PARTNER_CONNECTION_FAILURES = [
  "denied",
  "expired",
  "shop_in_other_account",
  "not_brazil",
  "seller_registration",
  "shop_banned",
  "error",
] as const;
export type PartnerConnectionFailure = (typeof PARTNER_CONNECTION_FAILURES)[number];

/**
 * A Shopee authorization a partner started for a student, with no SellBridge session: the OAuth
 * state (stored hashed) binds the callback to the organization and the partner's return address.
 */
export const partnerShopeeConnections = pgTable(
  "partner_shopee_connections",
  {
    id: uuid().primaryKey().defaultRandom(),
    developerApiKeyId: uuid().notNull(),
    subject: text().notNull(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    stateHash: text().notNull(),
    codeVerifier: text().notNull(),
    returnUrl: text().notNull(),
    status: text({ enum: PARTNER_CONNECTION_STATUSES }).notNull().default("pending"),
    failureReason: text({ enum: PARTNER_CONNECTION_FAILURES }),
    storeId: uuid().references(() => storeConnections.id, { onDelete: "set null" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("partner_shopee_connections_state_idx").on(table.stateHash),
    index("partner_shopee_connections_organization_idx").on(table.organizationId),
    index("partner_shopee_connections_key_idx").on(table.developerApiKeyId),
    index("partner_shopee_connections_store_idx").on(table.storeId),
    foreignKey({
      name: "partner_shopee_connections_key_fk",
      columns: [table.developerApiKeyId],
      foreignColumns: [developerApiKeys.id],
    }).onDelete("cascade"),
  ],
);
