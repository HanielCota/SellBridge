import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import type { SupplierConversationTopicId } from "@sellbridge/shared/supplier-conversation-topics";
import type { TicketCategory } from "@sellbridge/shared/ticket-rules";
import { and, eq, max, ne, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  organization,
  storeConnections,
  storeSuppliers,
  ticketMessages,
  tickets,
} from "../schema/index.ts";
import { insertAttachments, type NewAttachment } from "./support.ts";

/*
 * The supplier's side of starting a conversation: the stores that sell its products. A supplier
 * reaches a reseller only through such a store, never any other account.
 */

/** A live store selling the supplier's products, with the reseller account that owns it. */
export interface ResellerConversationStore {
  storeConnectionId: string;
  storeName: string;
  /** The reseller's account name: what the supplier reads, never their phone or e-mail. */
  resellerName: string;
}

export interface StoreOfSupplier extends ResellerConversationStore {
  tenantId: string;
}

function storesOfSupplier(database: Database, supplierId: string, condition?: SQL) {
  return database
    .select({
      storeConnectionId: storeConnections.id,
      storeName: storeConnections.shopName,
      resellerName: organization.name,
      tenantId: storeConnections.tenantId,
    })
    .from(storeSuppliers)
    .innerJoin(storeConnections, eq(storeConnections.id, storeSuppliers.storeConnectionId))
    .innerJoin(organization, eq(organization.id, storeConnections.tenantId))
    .where(
      and(
        eq(storeSuppliers.supplierId, supplierId),
        ne(storeConnections.status, "disconnected"),
        condition,
      ),
    );
}

/** The live stores that sell the supplier's products, by store name. */
export async function listSupplierConversationStores(
  database: Database,
  supplierId: string,
): Promise<ResellerConversationStore[]> {
  const rows = await storesOfSupplier(database, supplierId).orderBy(
    storeConnections.shopName,
    storeConnections.id,
  );
  return rows.map(({ tenantId: _tenantId, ...store }) => store);
}

/** The live stores that sell the supplier's products, with the reseller account of each. */
export async function listSupplierStoresWithResellers(
  database: Database,
  supplierId: string,
): Promise<StoreOfSupplier[]> {
  return storesOfSupplier(database, supplierId).orderBy(
    storeConnections.shopName,
    storeConnections.id,
  );
}

/** When this person last opened a conversation for the supplier, or null when never. */
export async function findLastSupplierOpenedAt(
  database: Database,
  input: { supplierId: string; authorId: string },
): Promise<Date | null> {
  const [row] = await database
    .select({ at: max(tickets.createdAt) })
    .from(tickets)
    .where(
      and(
        eq(tickets.audience, "supplier"),
        eq(tickets.supplierId, input.supplierId),
        eq(tickets.createdById, input.authorId),
      ),
    );
  return row?.at ?? null;
}

/** How long a notice waits for another notice of the same person before failing. */
const NOTICE_LOCK_WAIT_IN_SECONDS = 60;

/**
 * Runs `send` while holding this person's notice lock, shared by every web instance. Two notices
 * sent at once (two tabs, a repeated request) used to both pass the one-minute check and reach
 * every store twice; the second now waits and finds the conversations the first one opened.
 *
 * @throws When another notice of the same person holds the lock for more than 60 s.
 */
export async function withSupplierNoticeLock<Result>(
  database: Database,
  authorId: string,
  send: () => Promise<Result>,
): Promise<Result> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql.raw(`set local lock_timeout = '${NOTICE_LOCK_WAIT_IN_SECONDS}s'`),
    );
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`supplier-notice:${authorId}`}, 0))`,
    );
    return send();
  });
}

/**
 * The store a supplier writes to, with the reseller that owns it. Refused when the store does
 * not sell the supplier's products, is disconnected or does not exist: the same answer for all,
 * so a supplier learns nothing about other accounts.
 */
export async function requireSupplierConversationStore(
  database: Database,
  input: { supplierId: string; storeConnectionId: string },
): Promise<StoreOfSupplier> {
  const [store] = await storesOfSupplier(
    database,
    input.supplierId,
    eq(storeConnections.id, input.storeConnectionId),
  ).limit(1);
  if (store === undefined) {
    throw notFoundError(
      "Esta loja não vende mais os seus produtos. Escolha outra loja da lista para conversar.",
    );
  }
  return store;
}

/**
 * Opens a conversation the supplier writes first, in the reseller's account: its first message
 * is the supplier's side (`isAdmin`, as a supplier reply), so the conversation waits for the
 * store ("Respondido" for it, "Em andamento" for the supplier) and the supplier's queue keeps "A
 * fazer" for what waits on it.
 */
export async function createSupplierOpenedConversation(
  database: Database,
  input: {
    store: { tenantId: string; storeConnectionId: string };
    supplierId: string;
    authorId: string;
    message: {
      topic: SupplierConversationTopicId;
      category: TicketCategory;
      subject: string;
      body: string;
      attachments: readonly NewAttachment[];
    };
    now?: Date;
  },
): Promise<{ ticketId: string }> {
  const now = input.now ?? new Date();
  const { message } = input;
  return database.transaction(async (transaction) => {
    const [ticket] = await transaction
      .insert(tickets)
      .values({
        tenantId: input.store.tenantId,
        createdById: input.authorId,
        category: message.category,
        priority: "normal",
        subject: message.subject,
        audience: "supplier",
        supplierId: input.supplierId,
        storeConnectionId: input.store.storeConnectionId,
        supplierTopic: message.topic,
        status: "answered",
        awaitingSince: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: tickets.id });
    if (ticket === undefined) {
      throw conflictError("Não foi possível abrir a conversa. Tente enviar de novo.");
    }
    const [opening] = await transaction
      .insert(ticketMessages)
      .values({
        ticketId: ticket.id,
        authorId: input.authorId,
        isAdmin: true,
        body: message.body,
        createdAt: now,
      })
      .returning({ id: ticketMessages.id });
    if (opening === undefined) {
      throw conflictError("Não foi possível registrar a mensagem. Tente enviar de novo.");
    }
    await insertAttachments(transaction, ticket.id, opening.id, message.attachments);
    return { ticketId: ticket.id };
  });
}
