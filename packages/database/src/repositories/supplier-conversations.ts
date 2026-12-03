import { notFoundError, validationError } from "@sellbridge/shared/errors";
import { toPaginated, type Paginated, type Pagination } from "@sellbridge/shared/schemas";
import type { SupplierConversationTopicId } from "@sellbridge/shared/supplier-conversation-topics";
import { and, count, desc, eq, exists, ilike, isNotNull, ne, or, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orderItems,
  organization,
  orders,
  storeConnections,
  supplierProducts,
  storeSuppliers,
  suppliers,
  ticketAttachments,
  ticketMessages,
  ticketOrders,
  tickets,
} from "../schema/index.ts";
import {
  listFirstPinnedOrders,
  listLatestStoreAttachments,
  type ConversationSummaryOrder,
} from "./supplier-conversation-queue.ts";
import { supplierConversationSql } from "./support-audience.ts";
import { hasUnreadSql } from "./support-unread.ts";
import { containsPattern, matchesEveryWord } from "./sql/search-pattern.ts";

/*
 * The support conversations between a reseller and the supplier of one of their stores. They
 * are tickets with the `supplier` audience: the same thread, attachments, states and auto-close
 * as the website support, scoped here to the two sides that may read them.
 */

/** Who reads: the reseller's organization, or the supplier the conversation was sent to. */
export type ConversationViewer =
  | { readonly side: "reseller"; readonly tenantId: string }
  | { readonly side: "supplier"; readonly supplierId: string };

type TicketStatus = (typeof tickets.$inferSelect)["status"];

function viewerCondition(viewer: ConversationViewer): SQL | undefined {
  if (viewer.side === "reseller") {
    return and(supplierConversationSql, eq(tickets.tenantId, viewer.tenantId));
  }
  return and(supplierConversationSql, eq(tickets.supplierId, viewer.supplierId));
}

/** A reseller reads the supplier's messages as "unread"; a supplier, the reseller's. */
function readerOf(viewer: ConversationViewer, userId: string) {
  return { userId, side: viewer.side === "reseller" ? ("customer" as const) : ("staff" as const) };
}

export interface ConversationStore {
  storeConnectionId: string;
  storeName: string;
  supplierId: string | null;
  supplierName: string | null;
  /** A supplier the team still runs for them has no panel: nobody there would read it. */
  supplierAnswers: boolean;
}

/** The reseller's live stores, one row per supplier each sells; a pending store has one row. */
export async function listConversationStores(
  database: Database,
  tenantId: string,
): Promise<ConversationStore[]> {
  const rows = await database
    .select({
      storeConnectionId: storeConnections.id,
      storeName: storeConnections.shopName,
      supplierId: suppliers.id,
      supplierName: suppliers.name,
      supplierOrganizationId: suppliers.organizationId,
      supplierActive: suppliers.active,
    })
    .from(storeConnections)
    .leftJoin(storeSuppliers, eq(storeSuppliers.storeConnectionId, storeConnections.id))
    .leftJoin(suppliers, eq(suppliers.id, storeSuppliers.supplierId))
    .where(
      and(eq(storeConnections.tenantId, tenantId), ne(storeConnections.status, "disconnected")),
    )
    .orderBy(storeConnections.shopName, storeSuppliers.createdAt, storeSuppliers.supplierId);
  return rows.map(({ supplierOrganizationId, supplierActive, ...store }) => ({
    ...store,
    supplierAnswers: supplierOrganizationId !== null && supplierActive === true,
  }));
}

/**
 * The store and supplier a new conversation is about, refused when the store does not sell that
 * supplier or the supplier cannot answer.
 */
export async function requireConversationStore(
  database: Database,
  input: { tenantId: string; storeConnectionId: string; supplierId: string },
): Promise<{ supplierId: string; storeName: string }> {
  const stores = await listConversationStores(database, input.tenantId);
  const storeRows = stores.filter((item) => item.storeConnectionId === input.storeConnectionId);
  const [anyRow] = storeRows;
  if (anyRow === undefined) {
    throw notFoundError(
      "Loja não encontrada. Escolha outra loja ou confira em Lojas se ela continua conectada.",
    );
  }
  const store = storeRows.find((item) => item.supplierId === input.supplierId);
  if (store === undefined && anyRow.supplierId !== null) {
    throw validationError(`A loja ${anyRow.storeName} não vende mais este fornecedor`);
  }
  if (store === undefined || store.supplierId === null || !store.supplierAnswers) {
    throw validationError(
      `A loja ${anyRow.storeName} ainda não tem um fornecedor que atende pelo SellBridge`,
    );
  }
  return { supplierId: store.supplierId, storeName: store.storeName };
}

export interface ConversationOrder {
  orderId: string;
  externalOrderId: string;
  buyerName: string | null;
  orderedAt: Date;
  totalCents: number;
}

const orderColumns = {
  orderId: orders.id,
  externalOrderId: orders.externalOrderId,
  buyerName: orders.buyerName,
  orderedAt: orders.orderedAt,
  totalCents: orders.totalCents,
};

/** The order has at least one product of the supplier. */
function hasProductOfSupplier(database: Database, supplierId: string): SQL {
  return exists(
    database
      .select({ orderItemId: orderItems.id })
      .from(orderItems)
      .innerJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
      .where(and(eq(orderItems.orderId, orders.id), eq(supplierProducts.supplierId, supplierId))),
  );
}

/**
 * One page of a store's orders of the reseller, newest first, searched by order number or buyer.
 * With `supplierId` (a supplier writing), only the orders that have its products.
 */
export async function listConversationOrders(
  database: Database,
  input: {
    tenantId: string;
    storeConnectionId: string;
    supplierId?: string | undefined;
    search?: string | undefined;
    pagination: Pagination;
  },
): Promise<Paginated<ConversationOrder>> {
  const term = input.search === undefined || input.search.trim() === "" ? undefined : input.search;
  const where = and(
    eq(orders.tenantId, input.tenantId),
    eq(orders.storeConnectionId, input.storeConnectionId),
    input.supplierId === undefined ? undefined : hasProductOfSupplier(database, input.supplierId),
    term === undefined
      ? undefined
      : matchesEveryWord(term, [orders.externalOrderId, orders.buyerName]),
  );
  const { page, pageSize } = input.pagination;
  // The count and the page are independent reads: run them together.
  const [[totalRow], items] = await Promise.all([
    database.select({ total: count() }).from(orders).where(where),
    database
      .select(orderColumns)
      .from(orders)
      .where(where)
      .orderBy(desc(orders.orderedAt), desc(orders.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);
  return toPaginated(items, totalRow?.total ?? 0, input.pagination);
}

/** The suppliers whose products the order has, oldest item first; empty when none is known. */
async function listOrderSupplierIds(database: Database, orderId: string): Promise<string[]> {
  const rows = await database
    .selectDistinct({ supplierId: supplierProducts.supplierId })
    .from(orderItems)
    .innerJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
    .where(and(eq(orderItems.orderId, orderId), isNotNull(orderItems.supplierProductId)));
  return rows.map((row) => row.supplierId);
}

/**
 * An order the form linked: it must be of the reseller and of the store picked, and have
 * products of the supplier the conversation goes to (a mixed order has several). An order whose
 * products are not matched yet passes for a reseller, but never for the supplier writing
 * (`writtenBySupplier`): it only reaches the orders it can see.
 */
export async function requireConversationOrder(
  database: Database,
  input: {
    tenantId: string;
    storeConnectionId: string;
    orderId: string;
    supplierId: string;
    writtenBySupplier?: boolean;
  },
): Promise<ConversationOrder> {
  const [order] = await database
    .select(orderColumns)
    .from(orders)
    .where(
      and(
        eq(orders.id, input.orderId),
        eq(orders.tenantId, input.tenantId),
        eq(orders.storeConnectionId, input.storeConnectionId),
      ),
    )
    .limit(1);
  if (order === undefined) {
    throw validationError("Este pedido não é da loja escolhida; escolha um pedido da lista");
  }
  const supplierIds = await listOrderSupplierIds(database, input.orderId);
  const unknownSuppliersAllowed = input.writtenBySupplier !== true && supplierIds.length === 0;
  if (unknownSuppliersAllowed || supplierIds.includes(input.supplierId)) {
    return order;
  }
  if (input.writtenBySupplier === true) {
    throw validationError("Este pedido não tem produtos seus. Escolha um pedido da lista.");
  }
  throw validationError(
    "Este pedido não tem produtos deste fornecedor. Escolha o fornecedor dos produtos do pedido.",
  );
}

/** An order the form opened from: its store, and the suppliers whose products it has. */
export interface PrefilledConversationOrder extends ConversationOrder {
  storeConnectionId: string;
  supplierIds: string[];
}

/** An order of the reseller with its store: an order page prefills both in the form. */
export async function findConversationOrder(
  database: Database,
  input: { tenantId: string; orderId: string },
): Promise<PrefilledConversationOrder | null> {
  const [order] = await database
    .select({ ...orderColumns, storeConnectionId: orders.storeConnectionId })
    .from(orders)
    .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, input.tenantId)))
    .limit(1);
  if (order === undefined) {
    return null;
  }
  return { ...order, supplierIds: await listOrderSupplierIds(database, order.orderId) };
}

export interface ConversationSummary {
  id: string;
  subject: string;
  status: TicketStatus;
  topic: SupplierConversationTopicId | null;
  storeName: string | null;
  /** The reseller's account name: what the supplier reads, never their phone or e-mail. */
  resellerName: string;
  supplierName: string | null;
  /** The other side wrote after the reader last opened the conversation. */
  hasUnread: boolean;
  updatedAt: Date;
  /** The first order pinned to the conversation, the one it is about. */
  order: ConversationSummaryOrder | null;
  /** The store's latest file (a receipt, a photo); null when the store sent none. */
  latestStoreAttachmentId: string | null;
}

/** Subject, store name or the number of a pinned order: the supplier finds a case by its order. */
function searchCondition(database: Database, search: string | undefined): SQL | undefined {
  if (search === undefined) {
    return undefined;
  }
  const term = containsPattern(search);
  const pinnedOrderMatches = exists(
    database
      .select({ orderId: ticketOrders.orderId })
      .from(ticketOrders)
      .innerJoin(orders, eq(orders.id, ticketOrders.orderId))
      .where(and(eq(ticketOrders.ticketId, tickets.id), ilike(orders.externalOrderId, term))),
  );
  return or(
    ilike(tickets.subject, term),
    ilike(storeConnections.shopName, term),
    pinnedOrderMatches,
  );
}

function topicCondition(topic: SupplierConversationTopicId | undefined): SQL | undefined {
  return topic === undefined ? undefined : eq(tickets.supplierTopic, topic);
}

/** The viewer's conversations, newest activity first, with an unread dot for the reader. */
export async function listConversations(
  database: Database,
  input: {
    viewer: ConversationViewer;
    readerId: string;
    status?: TicketStatus | undefined;
    search?: string | undefined;
    topic?: SupplierConversationTopicId | undefined;
  },
  pagination: Pagination,
): Promise<Paginated<ConversationSummary>> {
  const where = and(
    viewerCondition(input.viewer),
    input.status === undefined ? undefined : eq(tickets.status, input.status),
    searchCondition(database, input.search),
    topicCondition(input.topic),
  );
  const [rows, totals] = await Promise.all([
    database
      .select({
        id: tickets.id,
        subject: tickets.subject,
        status: tickets.status,
        topic: tickets.supplierTopic,
        storeName: storeConnections.shopName,
        resellerName: organization.name,
        supplierName: suppliers.name,
        hasUnread: hasUnreadSql(readerOf(input.viewer, input.readerId)),
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .innerJoin(organization, eq(organization.id, tickets.tenantId))
      .leftJoin(storeConnections, eq(storeConnections.id, tickets.storeConnectionId))
      .leftJoin(suppliers, eq(suppliers.id, tickets.supplierId))
      .where(where)
      .orderBy(desc(tickets.updatedAt))
      .limit(pagination.pageSize)
      .offset((pagination.page - 1) * pagination.pageSize),
    database
      .select({ total: count() })
      .from(tickets)
      .leftJoin(storeConnections, eq(storeConnections.id, tickets.storeConnectionId))
      .where(where),
  ]);
  const ticketIds = rows.map((row) => row.id);
  const [pinnedOrders, storeAttachments] = await Promise.all([
    listFirstPinnedOrders(database, ticketIds),
    listLatestStoreAttachments(database, ticketIds),
  ]);
  const items = rows.map((row) => ({
    ...row,
    order: pinnedOrders.get(row.id) ?? null,
    latestStoreAttachmentId: storeAttachments.get(row.id) ?? null,
  }));
  return toPaginated(items, totals.at(0)?.total ?? 0, pagination);
}

/**
 * How many of the viewer's conversations sit in each state, under the same search and topic as
 * the list.
 */
export async function countConversationsByStatus(
  database: Database,
  input: {
    viewer: ConversationViewer;
    search?: string | undefined;
    topic?: SupplierConversationTopicId | undefined;
  },
): Promise<Record<TicketStatus, number>> {
  const rows = await database
    .select({ status: tickets.status, total: count() })
    .from(tickets)
    .leftJoin(storeConnections, eq(storeConnections.id, tickets.storeConnectionId))
    .where(
      and(
        viewerCondition(input.viewer),
        searchCondition(database, input.search),
        topicCondition(input.topic),
      ),
    )
    .groupBy(tickets.status);
  const totals: Record<TicketStatus, number> = { open: 0, answered: 0, closed: 0 };
  for (const row of rows) {
    totals[row.status] = row.total;
  }
  return totals;
}

/** Conversations with a message from the other side the reader has not opened yet. */
export async function countUnreadConversations(
  database: Database,
  input: { viewer: ConversationViewer; readerId: string },
): Promise<number> {
  const [row] = await database
    .select({ total: count() })
    .from(tickets)
    .where(
      and(viewerCondition(input.viewer), hasUnreadSql(readerOf(input.viewer, input.readerId))),
    );
  return row?.total ?? 0;
}

export interface ConversationAccess {
  id: string;
  status: TicketStatus;
  tenantId: string;
}

/**
 * The conversation as the viewer may reach it, or null: another reseller's, another supplier's,
 * a website ticket and an unknown id all look the same. Checked before any file is written.
 */
export async function findConversationForViewer(
  database: Database,
  input: { ticketId: string; viewer: ConversationViewer },
): Promise<ConversationAccess | null> {
  const [row] = await database
    .select({ id: tickets.id, status: tickets.status, tenantId: tickets.tenantId })
    .from(tickets)
    .where(and(eq(tickets.id, input.ticketId), viewerCondition(input.viewer)))
    .limit(1);
  return row ?? null;
}

/** A file of a conversation sent to this supplier; internal notes never reach a supplier. */
export async function getConversationAttachment(
  database: Database,
  input: { attachmentId: string; supplierId: string },
) {
  const [row] = await database
    .select({
      id: ticketAttachments.id,
      storageKey: ticketAttachments.storageKey,
      fileName: ticketAttachments.fileName,
      mimeType: ticketAttachments.mimeType,
    })
    .from(ticketAttachments)
    .innerJoin(tickets, eq(tickets.id, ticketAttachments.ticketId))
    .innerJoin(ticketMessages, eq(ticketMessages.id, ticketAttachments.messageId))
    .where(
      and(
        eq(ticketAttachments.id, input.attachmentId),
        viewerCondition({ side: "supplier", supplierId: input.supplierId }),
        eq(ticketMessages.isInternal, false),
      ),
    )
    .limit(1);
  if (row === undefined) {
    throw notFoundError("Anexo não encontrado. Atualize a conversa e abra o anexo de novo.");
  }
  return row;
}
