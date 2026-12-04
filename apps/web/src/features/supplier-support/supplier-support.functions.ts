import {
  closeConversationForSupplier,
  closeTicketForCustomer,
  countConversationsByStatus,
  countUnreadConversations,
  findConversationForViewer,
  findConversationOrder,
  getTicketThread,
  listConversationOrders,
  listConversations,
  listConversationStores,
  listFirstPinnedOrders,
  listSupplierConversationStores,
  listSupplierSupportRows,
  listTicketOrders,
  markTicketRead,
  requireSupplierConversationStore,
} from "@sellbridge/database/repositories";
import { forbiddenError, notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  conversationOrdersSchema,
  supplierConversationsSearchSchema,
  supplierSupportReportSearchSchema,
} from "@sellbridge/shared/schemas";
import {
  buildSupplierSupportReport,
  supplierReportBounds,
} from "@sellbridge/shared/supplier-support-report";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { accountMiddleware, staffMiddleware, tenantMiddleware } from "@/lib/server/middleware";
import { presentConversation } from "./conversation-thread";
import { conversationViewerOf, findConversationViewer } from "./conversation-viewer.server";

/** Orders per page of the new-conversation order picker; "Mostrar mais" asks for the next. */
const CONVERSATION_ORDERS_PAGE_SIZE = 8;

const ticketIdInput = z.object({ ticketId: z.uuid() });
const readInput = z.object({ ticketId: z.uuid(), lastMessageId: z.uuid() });

/** The reseller's stores, each with its supplier: step one of a new conversation. */
export const listMyConversationStores = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }) => listConversationStores(database, context.tenantId));

/** A supplier's step one: the stores that sell its products, each with its reseller. */
export const listMyResellerStores = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    const viewer = await conversationViewerOf(context);
    if (viewer.side !== "supplier") {
      throw forbiddenError("Esta lista é do fornecedor. Fale com um fornecedor em Suporte.");
    }
    return listSupplierConversationStores(database, viewer.supplierId);
  });

/** Which orders of the store the writer may attach: a supplier, only those with its products. */
async function conversationOrdersScope(
  context: { tenantId: string; profileKind: "seller" | "supplier" },
  storeConnectionId: string,
) {
  const viewer = await conversationViewerOf(context);
  if (viewer.side === "reseller") {
    return { tenantId: viewer.tenantId, supplierId: undefined };
  }
  const store = await requireSupplierConversationStore(database, {
    supplierId: viewer.supplierId,
    storeConnectionId,
  });
  return { tenantId: store.tenantId, supplierId: viewer.supplierId };
}

export const listMyConversationOrders = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(conversationOrdersSchema)
  .handler(async ({ context, data }) => {
    const scope = await conversationOrdersScope(context, data.storeConnectionId);
    return listConversationOrders(database, {
      ...scope,
      storeConnectionId: data.storeConnectionId,
      search: data.query,
      pagination: { page: data.page, pageSize: CONVERSATION_ORDERS_PAGE_SIZE },
    });
  });

/** The order an order page opened the form from, with its store; null when not the account's. */
export const getMyConversationOrder = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderId: z.uuid() }))
  .handler(async ({ context, data }) =>
    findConversationOrder(database, { tenantId: context.tenantId, orderId: data.orderId }),
  );

/**
 * "Fornecedores" for a store, "Revendedores" for a supplier: the same list, per side, with how
 * many conversations each state holds under the same search (the supplier's tab counts).
 */
export const listMyConversations = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(supplierConversationsSearchSchema)
  .handler(async ({ context, data }) => {
    const viewer = await conversationViewerOf(context);
    const [page, counts] = await Promise.all([
      listConversations(
        database,
        {
          viewer,
          readerId: context.userId,
          status: data.status,
          search: data.query,
          topic: data.assunto,
        },
        { page: data.page, pageSize: data.pageSize },
      ),
      countConversationsByStatus(database, { viewer, search: data.query, topic: data.assunto }),
    ]);
    return { ...page, side: viewer.side, counts };
  });

/** The supplier's answering report: how it answers the stores, over the last `dias` days. */
export const getMySupportReport = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(supplierSupportReportSearchSchema)
  .handler(async ({ context, data }) => {
    const viewer = await conversationViewerOf(context);
    if (viewer.side !== "supplier") {
      throw forbiddenError("O relatório de atendimento é do fornecedor.");
    }
    const now = new Date();
    const bounds = supplierReportBounds(data.dias, now);
    const rows = await listSupplierSupportRows(database, {
      supplierId: viewer.supplierId,
      ...bounds,
    });
    return buildSupplierSupportReport(rows, { days: data.dias, now });
  });

/** Conversations with a message from the other side this person has not read yet. */
export const countMyUnreadConversations = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    const viewer = await findConversationViewer(context);
    if (viewer === null) {
      return 0;
    }
    return countUnreadConversations(database, { viewer, readerId: context.userId });
  });

async function requireConversation(
  context: { tenantId: string; profileKind: "seller" | "supplier" },
  ticketId: string,
) {
  const viewer = await conversationViewerOf(context);
  const access = await findConversationForViewer(database, { ticketId, viewer });
  if (access === null) {
    throw notFoundError("Conversa não encontrada. Volte à lista de conversas e abra de novo.");
  }
  return viewer;
}

/** The thread as this side reads it: brand and store names, never the other side's contacts. */
export const getMyConversation = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    const viewer = await requireConversation(context, data.ticketId);
    const [thread, orders, pinned] = await Promise.all([
      getTicketThread(database, data.ticketId, null),
      listTicketOrders(database, data.ticketId),
      listFirstPinnedOrders(database, [data.ticketId]),
    ]);
    return {
      ...presentConversation(thread, orders, viewer.side),
      side: viewer.side,
      viewerId: context.userId,
      // The supplier's "Ver pedido" needs where its parcel is; the store links its own order.
      supplierOrder: viewer.side === "supplier" ? (pinned.get(data.ticketId) ?? null) : null,
    };
  });

export const markMyConversationRead = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(readInput)
  .handler(async ({ context, data }) => {
    await requireConversation(context, data.ticketId);
    if (context.impersonatedBy !== null) {
      return { ok: true };
    }
    await markTicketRead(database, {
      ticketId: data.ticketId,
      userId: context.userId,
      tenantId: null,
      lastMessageId: data.lastMessageId,
    });
    return { ok: true };
  });

/** "Resolvido": the store closes it; a new message from the store opens it again. */
export const closeMyConversation = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    await requireConversation(context, data.ticketId);
    await closeTicketForCustomer(database, {
      ticketId: data.ticketId,
      tenantId: context.tenantId,
      userId: context.userId,
    });
    logger.info("supplier_support.closed", { ticketId: data.ticketId });
    return { ok: true };
  });

/** "Finalizar": the supplier closes it; the store's next message brings it back to "A fazer". */
export const finishMyConversation = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    const viewer = await conversationViewerOf(context);
    if (viewer.side !== "supplier") {
      throw notFoundError("Conversa não encontrada. Volte à lista de conversas e abra de novo.");
    }
    await closeConversationForSupplier(database, {
      ticketId: data.ticketId,
      supplierId: viewer.supplierId,
      userId: context.userId,
    });
    logger.info("supplier_support.finished", { ticketId: data.ticketId });
    return { ok: true };
  });

/** The team reads a conversation from its inbox, with both sides named, to spot deals outside. */
export const staffGetConversation = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.answer")])
  .validator(ticketIdInput)
  .handler(async ({ data }) => {
    const [thread, orders] = await Promise.all([
      getTicketThread(database, data.ticketId, null),
      listTicketOrders(database, data.ticketId),
    ]);
    if (thread.ticket.audience !== "supplier") {
      throw notFoundError("Conversa não encontrada. Volte à lista de conversas e abra de novo.");
    }
    return presentConversation(thread, orders, "team");
  });
