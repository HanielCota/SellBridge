import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { developerApiKeys } from "./developer-api.ts";
import { tickets } from "./support.ts";

export const PARTNER_ACCOUNT_OUTCOMES = [
  "created",
  "linked_by_email",
  "linked_by_cpf",
  "needs_support",
] as const;
export type PartnerAccountOutcome = (typeof PARTNER_ACCOUNT_OUTCOMES)[number];

export const PARTNER_SUPPORT_REASONS = [
  "loja_pronta_email_in_other_area",
  "loja_pronta_cpf_ambiguous",
] as const;
export type PartnerSupportReason = (typeof PARTNER_SUPPORT_REASONS)[number];

/**
 * What `POST /accounts` decided for each Loja Pronta student (subject), so a repeat answers the
 * same. Linked outcomes also have their `loja_pronta_links` row; `needs_support` has none. No
 * CPF or e-mail is kept here.
 */
export const partnerAccounts = pgTable(
  "partner_accounts",
  {
    subject: text().primaryKey(),
    outcome: text({ enum: PARTNER_ACCOUNT_OUTCOMES }).notNull(),
    organizationId: text().references(() => organization.id, { onDelete: "set null" }),
    supportReason: text({ enum: PARTNER_SUPPORT_REASONS }),
    supportTicketId: uuid().references(() => tickets.id, { onDelete: "set null" }),
    developerApiKeyId: uuid().references(() => developerApiKeys.id, { onDelete: "set null" }),
    /**
     * When the owner of a linked account signed in to SellBridge and confirmed the link. Set at
     * creation for a new account; null keeps a linked account pending (no bridge entry, no
     * consents, no publishing).
     */
    ownerConfirmedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "partner_accounts_outcome_check",
      sql`${table.outcome} in ('created', 'linked_by_email', 'linked_by_cpf', 'needs_support')`,
    ),
    index("partner_accounts_organization_idx").on(table.organizationId),
    index("partner_accounts_support_ticket_idx").on(table.supportTicketId),
    index("partner_accounts_developer_api_key_idx").on(table.developerApiKeyId),
  ],
);

/**
 * The one-time "podem montar e publicar minha loja" a student gave on the Loja Pronta screen: the
 * exact text and version, when, from where. One row per organization; a new text version
 * replaces it.
 */
export const partnerPublishAuthorizations = pgTable(
  "partner_publish_authorizations",
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: text().notNull(),
    subject: text().notNull(),
    text: text().notNull(),
    textVersion: text().notNull(),
    acceptedAt: timestamp({ withTimezone: true }).notNull(),
    ip: text().notNull(),
    userAgent: text().notNull(),
    developerApiKeyId: uuid(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "partner_publish_authorizations_organization_fk",
      columns: [table.organizationId],
      foreignColumns: [organization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "partner_publish_authorizations_developer_api_key_fk",
      columns: [table.developerApiKeyId],
      foreignColumns: [developerApiKeys.id],
    }).onDelete("set null"),
    uniqueIndex("partner_publish_authorizations_organization_idx").on(table.organizationId),
    index("partner_publish_authorizations_developer_api_key_idx").on(table.developerApiKeyId),
  ],
);

/**
 * The Idempotency-Key a partner sent with a request, and a hash of its body: the same key with
 * another body is refused for 7 days. The requests themselves are safe to repeat, so the answer
 * is computed again instead of stored.
 */
export const partnerIdempotencyKeys = pgTable(
  "partner_idempotency_keys",
  {
    developerApiKeyId: uuid().notNull(),
    idempotencyKey: text().notNull(),
    operation: text().notNull(),
    fingerprint: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "partner_idempotency_keys_pk",
      columns: [table.developerApiKeyId, table.idempotencyKey],
    }),
    foreignKey({
      name: "partner_idempotency_keys_developer_api_key_fk",
      columns: [table.developerApiKeyId],
      foreignColumns: [developerApiKeys.id],
    }).onDelete("cascade"),
    index("partner_idempotency_keys_created_idx").on(table.createdAt),
  ],
);
