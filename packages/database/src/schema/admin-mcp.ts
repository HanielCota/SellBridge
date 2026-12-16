import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.ts";

/**
 * Keys an admin pastes into Claude so it can read the admin "Problemas" through the MCP
 * endpoint. Read-only by design; only the SHA-256 of the secret is stored. A key works only while
 * its creator still has the admin role and is not blocked (checked on every request).
 */
export const adminMcpKeys = pgTable(
  "admin_mcp_keys",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    prefix: text().notNull(),
    secretHash: text().notNull(),
    createdByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastUsedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedByUserId: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("admin_mcp_keys_secret_hash_idx").on(table.secretHash),
    index("admin_mcp_keys_created_at_idx").on(table.createdAt),
    index("admin_mcp_keys_created_by_idx").on(table.createdByUserId),
  ],
);

/** Requests per key and fixed one-minute window, pruned as new windows open. */
export const adminMcpRateLimits = pgTable(
  "admin_mcp_rate_limits",
  {
    keyId: uuid()
      .notNull()
      .references(() => adminMcpKeys.id, { onDelete: "cascade" }),
    windowStart: timestamp({ withTimezone: true }).notNull(),
    requests: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.keyId, table.windowStart] })],
);
