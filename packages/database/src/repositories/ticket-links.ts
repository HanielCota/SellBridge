import { notFoundError, validationError } from "@sellbridge/shared/errors";
import { toPaginated, type Paginated, type Pagination } from "@sellbridge/shared/schemas";
import { and, asc, count, desc, eq, ne, notExists, sql } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import { matchesEveryWord } from "./sql/search-pattern.ts";
import {
  member,
  orders,
  storeConnections,
  ticketEvents,
  ticketFollowers,
  ticketOrders,
  tickets,
  user,
} from "../schema/index.ts";

/*
 * What hangs off a ticket besides the conversation: the orders it is about and the people of
 * the store who get the e-mails. Every write is scoped to the reseller's tenant.
 */

type OrderStatus = (typeof orders.$inferSelect)["status"];
type Marketplace = (typeof storeConnections.$inferSelect)["marketplace"];

export interface LinkedOrder {
  orderId: string;
  externalOrderId: string;
  status: OrderStatus;
  totalCents: number;
  orderedAt: Date;
  buyerName: string | null;
  storeName: string;
  marketplace: Marketplace;
}

export interface TicketFollower {
  userId: string;
  name: string;
  email: string;
  /** Gets an e-mail when support answers. */
  notify: boolean;
  /** Opened the ticket: follows it without being added. */
  isRequester: boolean;
}

const orderColumns = {
  orderId: orders.id,
  externalOrderId: orders.externalOrderId,
  status: orders.status,
  totalCents: orders.totalCents,
  orderedAt: orders.orderedAt,
  buyerName: orders.buyerName,
  storeName: storeConnections.shopName,
  marketplace: storeConnections.marketplace,
};

/** Locks the reseller's ticket so links and their history land in a consistent order. */
async function lockTenantTicket(transaction: Transaction, ticketId: string, tenantId: string) {
  const [ticket] = await transaction
    .select({ id: tickets.id, createdById: tickets.createdById })
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1)
    .for("update");
  if (!ticket) {
    throw notFoundError("Chamado não encontrado. Volte à lista de chamados e abra de novo.");
  }
  return ticket;
}

async function findTenantOrder(transaction: Transaction, orderId: string, tenantId: string) {
  const [order] = await transaction
    .select({ id: orders.id, externalOrderId: orders.externalOrderId })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)))
    .limit(1);
  if (!order) {
    throw notFoundError("Pedido não encontrado. Atualize a página e escolha outro pedido.");
  }
  return order;
}

export async function listTicketOrders(
  database: Database,
  ticketId: string,
): Promise<LinkedOrder[]> {
  return database
    .select(orderColumns)
    .from(ticketOrders)
    .innerJoin(orders, eq(orders.id, ticketOrders.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(eq(ticketOrders.ticketId, ticketId))
    .orderBy(asc(ticketOrders.createdAt));
}

/**
 * The reseller's newest support ticket about this order that is not closed, or null: a screen
 * that sends the reseller to support opens it instead of a second ticket on the same order.
 */
export async function findOpenSupportTicketForOrder(
  database: Database,
  input: { tenantId: string; orderId: string },
): Promise<string | null> {
  const [row] = await database
    .select({ id: tickets.id })
    .from(ticketOrders)
    .innerJoin(tickets, eq(tickets.id, ticketOrders.ticketId))
    .where(
      and(
        eq(ticketOrders.orderId, input.orderId),
        eq(tickets.tenantId, input.tenantId),
        eq(tickets.audience, "platform"),
        ne(tickets.status, "closed"),
      ),
    )
    .orderBy(desc(tickets.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** One page of the tenant's orders not linked to this ticket yet, newest first, optionally searched. */
export async function listLinkableOrders(
  database: Database,
  input: {
    tenantId: string;
    /** Leaves out the orders this ticket already has; absent before the ticket exists. */
    ticketId?: string | undefined;
    search?: string | undefined;
    pagination: Pagination;
  },
): Promise<Paginated<LinkedOrder>> {
  const alreadyLinked =
    input.ticketId === undefined
      ? undefined
      : notExists(
          database
            .select({ one: sql`1` })
            .from(ticketOrders)
            .where(
              and(eq(ticketOrders.ticketId, input.ticketId), eq(ticketOrders.orderId, orders.id)),
            ),
        );
  const where = and(
    eq(orders.tenantId, input.tenantId),
    alreadyLinked,
    input.search
      ? matchesEveryWord(input.search, [orders.externalOrderId, orders.buyerName])
      : undefined,
  );
  const { page, pageSize } = input.pagination;
  // The count and the page are independent reads: run them together.
  const [[totalRow], items] = await Promise.all([
    database.select({ total: count() }).from(orders).where(where),
    database
      .select(orderColumns)
      .from(orders)
      .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
      .where(where)
      .orderBy(desc(orders.orderedAt), desc(orders.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);
  return toPaginated(items, totalRow?.total ?? 0, input.pagination);
}

/**
 * Orders one ticket may pin. A conversation is about a few orders; without a ceiling the thread
 * listed every one of them (no LIMIT) and a script could pin thousands.
 */
export const MAX_TICKET_ORDERS = 20;

/** Pins an order of the same store to the ticket; linking it twice changes nothing. */
export async function linkTicketOrder(
  database: Database,
  input: { ticketId: string; tenantId: string; orderId: string; actorId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await database.transaction(async (transaction) => {
    const ticket = await lockTenantTicket(transaction, input.ticketId, input.tenantId);
    const order = await findTenantOrder(transaction, input.orderId, input.tenantId);
    // Counted under the ticket's lock, so two links at once cannot both take the last place.
    const [linked] = await transaction
      .select({ total: count() })
      .from(ticketOrders)
      .where(and(eq(ticketOrders.ticketId, ticket.id), ne(ticketOrders.orderId, order.id)));
    if ((linked?.total ?? 0) >= MAX_TICKET_ORDERS) {
      throw validationError(
        `Um chamado pode ter até ${MAX_TICKET_ORDERS} pedidos vinculados; desvincule um para incluir outro`,
      );
    }
    const inserted = await transaction
      .insert(ticketOrders)
      .values({ ticketId: ticket.id, orderId: order.id, linkedById: input.actorId, createdAt: now })
      .onConflictDoNothing()
      .returning({ orderId: ticketOrders.orderId });
    if (inserted.length === 0) {
      return;
    }
    await transaction.insert(ticketEvents).values({
      ticketId: ticket.id,
      actorId: input.actorId,
      type: "order_linked",
      fromValue: null,
      toValue: order.externalOrderId,
      createdAt: now,
    });
  });
}

export async function unlinkTicketOrder(
  database: Database,
  input: { ticketId: string; tenantId: string; orderId: string; actorId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await database.transaction(async (transaction) => {
    const ticket = await lockTenantTicket(transaction, input.ticketId, input.tenantId);
    const order = await findTenantOrder(transaction, input.orderId, input.tenantId);
    const removed = await transaction
      .delete(ticketOrders)
      .where(and(eq(ticketOrders.ticketId, ticket.id), eq(ticketOrders.orderId, order.id)))
      .returning({ orderId: ticketOrders.orderId });
    if (removed.length === 0) {
      return;
    }
    await transaction.insert(ticketEvents).values({
      ticketId: ticket.id,
      actorId: input.actorId,
      type: "order_unlinked",
      fromValue: order.externalOrderId,
      toValue: null,
      createdAt: now,
    });
  });
}

/** The requester first, then the colleagues added to the ticket. */
export async function listTicketFollowers(
  database: Database,
  ticketId: string,
): Promise<TicketFollower[]> {
  const [requester] = await database
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      notify: sql<boolean>`coalesce(${ticketFollowers.notify}, true)`,
    })
    .from(tickets)
    .innerJoin(user, eq(user.id, tickets.createdById))
    .leftJoin(
      ticketFollowers,
      and(eq(ticketFollowers.ticketId, tickets.id), eq(ticketFollowers.userId, user.id)),
    )
    .where(eq(tickets.id, ticketId))
    .limit(1);
  if (!requester) {
    throw notFoundError("Chamado não encontrado. Volte à lista de chamados e abra de novo.");
  }
  const others = await database
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      notify: ticketFollowers.notify,
    })
    .from(ticketFollowers)
    .innerJoin(user, eq(user.id, ticketFollowers.userId))
    .where(
      and(eq(ticketFollowers.ticketId, ticketId), ne(ticketFollowers.userId, requester.userId)),
    )
    .orderBy(asc(ticketFollowers.createdAt));
  return [
    { ...requester, isRequester: true },
    ...others.map((follower) => ({ ...follower, isRequester: false })),
  ];
}

/**
 * Who to e-mail when support answers: every follower who did not turn it off and is still an
 * active member of the ticket's store. Leaving the store or being banned stops the e-mails.
 */
export async function findTicketEmailRecipients(
  database: Database,
  ticketId: string,
): Promise<{ userId: string; name: string; email: string }[]> {
  const followers = await listTicketFollowers(database, ticketId);
  const activeMembers = await database
    .select({ userId: member.userId })
    .from(tickets)
    .innerJoin(member, eq(member.organizationId, tickets.tenantId))
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(tickets.id, ticketId), sql`coalesce(${user.banned}, false) = false`));
  const activeIds = new Set(activeMembers.map((row) => row.userId));
  return followers
    .filter((follower) => follower.notify && activeIds.has(follower.userId))
    .map(({ userId, name, email }) => ({ userId, name, email }));
}

/** Turns the support e-mails of this ticket on or off for one person of the store. */
export async function setTicketNotifications(
  database: Database,
  input: { ticketId: string; tenantId: string; userId: string; notify: boolean; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await database.transaction(async (transaction) => {
    const ticket = await lockTenantTicket(transaction, input.ticketId, input.tenantId);
    await transaction
      .insert(ticketFollowers)
      .values({
        ticketId: ticket.id,
        userId: input.userId,
        notify: input.notify,
        addedById: input.userId,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [ticketFollowers.ticketId, ticketFollowers.userId],
        set: { notify: input.notify },
      });
  });
}

/** People of the store, to pick who else should follow a ticket. */
export async function listTenantColleagues(
  database: Database,
  tenantId: string,
): Promise<{ userId: string; name: string; email: string }[]> {
  return database
    .select({ userId: user.id, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, tenantId))
    .orderBy(asc(user.name));
}

/** Adds a colleague of the same store to the ticket's e-mails (again, if they had muted it). */
export async function addTicketFollower(
  database: Database,
  input: { ticketId: string; tenantId: string; userId: string; actorId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await database.transaction(async (transaction) => {
    const ticket = await lockTenantTicket(transaction, input.ticketId, input.tenantId);
    const [membership] = await transaction
      .select({ userId: member.userId })
      .from(member)
      .where(and(eq(member.organizationId, input.tenantId), eq(member.userId, input.userId)))
      .limit(1);
    if (!membership) {
      throw validationError("Escolha alguém da sua equipe");
    }
    const [existing] = await transaction
      .select({ notify: ticketFollowers.notify })
      .from(ticketFollowers)
      .where(and(eq(ticketFollowers.ticketId, ticket.id), eq(ticketFollowers.userId, input.userId)))
      .limit(1);
    const alreadyFollows = existing ? existing.notify : ticket.createdById === input.userId;
    if (alreadyFollows) {
      return;
    }
    await transaction
      .insert(ticketFollowers)
      .values({
        ticketId: ticket.id,
        userId: input.userId,
        notify: true,
        addedById: input.actorId,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [ticketFollowers.ticketId, ticketFollowers.userId],
        set: { notify: true, addedById: input.actorId },
      });
    await transaction.insert(ticketEvents).values({
      ticketId: ticket.id,
      actorId: input.actorId,
      type: "follower_added",
      fromValue: null,
      toValue: input.userId,
      createdAt: now,
    });
  });
}
