import {
  addTicketFollower,
  assignTicket,
  reassignOverdueTickets,
  closeTicketForCustomer,
  countStaffQueues,
  countUnreadSupportReplies,
  getSupportPerformanceRows,
  describeTicketAbout,
  findBillingHolder,
  findReturnClaimByTicket,
  getTicketSubject,
  getTicketThread,
  linkTicketOrder,
  listLinkableOrders,
  listStaffTickets,
  listSupportStaff,
  listTenantColleagues,
  listTenantTickets,
  listTicketFollowers,
  listTicketOrders,
  markTicketRead,
  rateTicket,
  setTicketCategory,
  setTicketNotifications,
  setTicketPriority,
  setTicketStatus,
} from "@sellbridge/database/repositories";
import type { ReturnClaimView } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import {
  addTicketFollowerSchema,
  assignTicketSchema,
  reassignOverdueSchema,
  linkableOrdersSchema,
  rateTicketSchema,
  setTicketCategorySchema,
  setTicketPrioritySchema,
  staffTicketsSearchSchema,
  supportPerformanceInputSchema,
  ticketNotificationsSchema,
  ticketOrderLinkSchema,
  ticketsSearchSchema,
} from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { isAssistantMessage } from "@sellbridge/shared/support-assistant";
import { buildSupportPerformanceReport } from "@sellbridge/shared/support-performance";
import { comparablePreviousRange, resolvePeriod } from "@sellbridge/shared/period-range";
import { customerContactForStaff } from "@/features/admin/customer-contact";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { auth } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { staffMiddleware, accountMiddleware } from "@/lib/server/middleware";

/** How many other tickets of the same store the team sees next to a thread. */
const RELATED_TICKETS_LIMIT = 5;
/** Tickets listed in the support button's menu. */
const RECENT_TICKETS_LIMIT = 3;
/** Orders per page of the "link an order" picker; "Mostrar mais" asks for the next. */
const LINKABLE_ORDERS_PAGE_SIZE = 8;

const ticketIdInput = z.object({ ticketId: z.uuid() });
/** The last message on screen when the thread was marked read. */
const readInput = z.object({ ticketId: z.uuid(), lastMessageId: z.uuid() });

/**
 * The claim as the ticket's customer reads it: the supplier must never learn who the reseller
 * is, so the reseller's name stays with the team.
 */
function customerReturnClaim(claim: ReturnClaimView | null) {
  if (claim === null) {
    return null;
  }
  const { sellerName: _sellerName, decidedByName: _decidedByName, ...visible } = claim;
  return visible;
}

/** An admin looking around as the customer must not clear the customer's unread replies. */
async function isImpersonating(): Promise<boolean> {
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  return Boolean(session?.session.impersonatedBy);
}

export const listMyTickets = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(ticketsSearchSchema)
  .handler(async ({ context, data }) =>
    listTenantTickets(
      database,
      context.tenantId,
      { status: data.status, search: data.query, readerId: context.userId },
      { page: data.page, pageSize: data.pageSize },
    ),
  );

/** What the support button shows: unread replies and the latest tickets. */
export const getMySupportOverview = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    const [unread, recent] = await Promise.all([
      countUnreadSupportReplies(database, context.tenantId, context.userId),
      listTenantTickets(
        database,
        context.tenantId,
        { readerId: context.userId },
        { page: 1, pageSize: RECENT_TICKETS_LIMIT },
      ),
    ]);
    return { unread, recent: recent.items, total: recent.total };
  });

/** The thread plus what hangs off it: linked orders and who gets the e-mails. */
export const getMyTicket = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    const thread = await getTicketThread(database, data.ticketId, context.tenantId);
    const [orders, followers, subject, returnClaim] = await Promise.all([
      listTicketOrders(database, thread.ticket.id),
      listTicketFollowers(database, thread.ticket.id),
      getTicketSubject(database, thread.ticket.id),
      findReturnClaimByTicket(database, thread.ticket.id),
    ]);
    const me = followers.find((follower) => follower.userId === context.userId);
    return {
      ...thread,
      orders,
      followers,
      subject,
      returnClaim: customerReturnClaim(returnClaim),
      viewerId: context.userId,
      notifyMe: me?.notify ?? false,
    };
  });

export const listMyLinkableOrders = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(linkableOrdersSchema)
  .handler(async ({ context, data }) =>
    listLinkableOrders(database, {
      tenantId: context.tenantId,
      ticketId: data.ticketId,
      search: data.query,
      pagination: { page: data.page, pageSize: LINKABLE_ORDERS_PAGE_SIZE },
    }),
  );

export const linkMyTicketOrder = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(ticketOrderLinkSchema)
  .handler(async ({ context, data }) => {
    await linkTicketOrder(database, {
      ...data,
      tenantId: context.tenantId,
      actorId: context.userId,
    });
    return { ok: true };
  });

export const setMyTicketNotifications = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(ticketNotificationsSchema)
  .handler(async ({ context, data }) => {
    await setTicketNotifications(database, {
      ...data,
      tenantId: context.tenantId,
      userId: context.userId,
    });
    return { ok: true };
  });

/** People of the store who could also follow a ticket. */
export const listMyColleagues = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => listTenantColleagues(database, context.tenantId));

export const addMyTicketFollower = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(addTicketFollowerSchema)
  .handler(async ({ context, data }) => {
    await addTicketFollower(database, {
      ...data,
      tenantId: context.tenantId,
      actorId: context.userId,
    });
    logger.info("support.follower_added", { ticketId: data.ticketId });
    return { ok: true };
  });

export const markMyTicketRead = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(readInput)
  .handler(async ({ context, data }) => {
    if (await isImpersonating()) {
      return { ok: true };
    }
    await markTicketRead(database, {
      ticketId: data.ticketId,
      userId: context.userId,
      tenantId: context.tenantId,
      lastMessageId: data.lastMessageId,
    });
    return { ok: true };
  });

export const closeMyTicket = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    await closeTicketForCustomer(database, {
      ticketId: data.ticketId,
      tenantId: context.tenantId,
      userId: context.userId,
    });
    logger.info("support.closed_by_customer", { ticketId: data.ticketId });
    return { ok: true };
  });

export const rateMyTicket = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(rateTicketSchema)
  .handler(async ({ context, data }) => {
    await rateTicket(database, {
      ticketId: data.ticketId,
      tenantId: context.tenantId,
      userId: context.userId,
      rating: data.rating,
      comment: data.comment,
    });
    logger.info("support.rated", { ticketId: data.ticketId, rating: data.rating });
    return { ok: true };
  });

export const staffListTickets = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.answer")])
  .validator(staffTicketsSearchSchema)
  .handler(async ({ context, data }) =>
    listStaffTickets(
      database,
      {
        queue: data.queue,
        status: data.status,
        priority: data.priority,
        category: data.category,
        situationId: data.situacao,
        assigneeId: data.responsavel,
        customerKind: customerKindOf(data.origem),
        search: data.query,
        viewerId: context.userId,
      },
      { page: data.page, pageSize: data.pageSize },
    ),
  );

export const staffQueueCounts = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.answer")])
  .handler(async ({ context }) => countStaffQueues(database, context.userId));

export const staffGetTicket = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.answer")])
  .validator(ticketIdInput)
  .handler(async ({ context, data }) => {
    const thread = await getTicketThread(database, data.ticketId, null);
    const [history, orders, holder] = await Promise.all([
      listTenantTickets(
        database,
        thread.ticket.tenantId,
        {},
        { page: 1, pageSize: RELATED_TICKETS_LIMIT + 1 },
      ),
      listTicketOrders(database, thread.ticket.id),
      findBillingHolder(database, thread.ticket.tenantId),
    ]);
    const [subject, returnClaim] = await Promise.all([
      getTicketSubject(database, thread.ticket.id),
      findReturnClaimByTicket(database, thread.ticket.id),
    ]);
    return {
      ...thread,
      // The assistant's answer opens the thread on its own card, outside the conversation.
      messages: thread.messages.filter((message) => !isAssistantMessage(message)),
      assistantAnswer: thread.messages.find(isAssistantMessage) ?? null,
      orders,
      subject,
      returnClaim,
      customerContact: customerContactForStaff(context.role, holder),
      relatedTickets: history.items
        .filter((item) => item.id !== thread.ticket.id)
        .slice(0, RELATED_TICKETS_LIMIT),
      relatedTotal: Math.max(0, history.total - 1),
    };
  });

export const staffMarkTicketRead = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.answer")])
  .validator(readInput)
  .handler(async ({ context, data }) => {
    await markTicketRead(database, {
      ticketId: data.ticketId,
      userId: context.userId,
      tenantId: null,
      lastMessageId: data.lastMessageId,
    });
    return { ok: true };
  });

/** The team members a ticket can be handed to. */
export const listSupportTeam = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.answer")])
  .handler(async () => listSupportStaff(database));

/**
 * Reopen or close. "Answered" only comes with a public reply: set on its own it would stop the
 * response clock and schedule the auto-close while the customer never heard back.
 */
export const staffSetTicketStatus = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.triage")])
  .validator(z.object({ ticketId: z.uuid(), status: z.enum(["open", "closed"]) }))
  .handler(async ({ context, data }) => {
    await setTicketStatus(database, {
      ticketId: data.ticketId,
      status: data.status,
      actorId: context.userId,
    });
    logger.info("support.status_changed", {
      ticketId: data.ticketId,
      status: data.status,
      staffId: context.userId,
    });
    return { ok: true };
  });

/**
 * Anyone on the team can take a ticket or give back their own; handing it to someone else,
 * or taking it from a colleague, needs `support.assign_others` (supervisors and admins).
 */
export const staffAssignTicket = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.triage")])
  .validator(assignTicketSchema)
  .handler(async ({ context, data }) => {
    await assignTicket(database, {
      ticketId: data.ticketId,
      assigneeId: data.assigneeId,
      actorId: context.userId,
      mayAssignOthers: hasStaffPermission(context.role, "support.assign_others"),
    });
    logger.info("support.assigned", {
      ticketId: data.ticketId,
      assigneeId: data.assigneeId,
      staffId: context.userId,
    });
    return { ok: true };
  });

export const staffSetTicketPriority = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.triage")])
  .validator(setTicketPrioritySchema)
  .handler(async ({ context, data }) => {
    await setTicketPriority(database, { ...data, actorId: context.userId });
    return { ok: true };
  });

export const staffSetTicketCategory = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.triage")])
  .validator(setTicketCategorySchema)
  .handler(async ({ context, data }) => {
    await setTicketCategory(database, { ...data, actorId: context.userId });
    return { ok: true };
  });

const CUSTOMER_KINDS = { revendedor: "seller", fornecedor: "supplier" } as const;

function customerKindOf(origem: "revendedor" | "fornecedor" | undefined) {
  return origem === undefined ? undefined : CUSTOMER_KINDS[origem];
}

/** The support performance report: the period and the one before it, for the comparisons. */
export const staffSupportPerformance = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.metrics")])
  .validator(supportPerformanceInputSchema)
  .handler(async ({ data }) => {
    const now = new Date();
    const resolved = resolvePeriod(data, now);
    // An ongoing period compares with the same stretch of the one before, like the monthly report.
    const previousUntil = comparablePreviousRange(resolved, now).to;
    const period = { preset: data.period, ...resolved, previousUntil };
    const rows = await getSupportPerformanceRows(database, {
      previousSince: period.previousFrom,
      since: period.from,
      now,
    });
    return buildSupportPerformanceReport({ rows, now, period, origin: data.origem });
  });

/** Hands a person's late tickets to a colleague with room; supervisors and admins only. */
export const staffReassignOverdue = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("support.assign_others")])
  .validator(reassignOverdueSchema)
  .handler(async ({ context, data }) => {
    const moved = await reassignOverdueTickets(database, {
      fromId: data.fromId,
      toId: data.toId,
      actorId: context.userId,
    });
    logger.info("support.reassigned_overdue", {
      fromId: data.fromId,
      toId: data.toId,
      moved,
      staffId: context.userId,
    });
    return { moved };
  });

const ticketAboutPreviewInput = z.object({
  orderId: z.uuid().optional(),
  storeConnectionId: z.uuid().optional(),
  listingId: z.uuid().optional(),
});

/** Names of what a new ticket will be about, from the screen that opened the form. */
export const getTicketAboutPreview = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .validator(ticketAboutPreviewInput)
  .handler(async ({ context, data }) => describeTicketAbout(database, context.tenantId, data));
