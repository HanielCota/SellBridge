import { z } from "zod";
import { LISTING_REMOVAL_UNDO_WINDOW_IN_MS, MARKETPLACES } from "../schemas/stores.ts";
import { withTraceIdField } from "./log-trace.ts";

/** Queue names shared by the web app (producer) and the worker (consumer). */
export const QUEUE_NAMES = {
  publishListing: "publish-listing",
  tokenRefresh: "token-refresh",
  webhookEvents: "webhook-events",
  stockPriceSync: "stock-price-sync",
  /** Outbound webhooks to integrators (public API), not marketplace notifications. */
  webhookDelivery: "webhook-delivery",
  /** Re-queues lost publish jobs and ends publications stuck mid-call. */
  publishRecovery: "publish-recovery",
  /** Re-enqueues marketplace events stored but never processed. */
  webhookEventSweep: "webhook-event-sweep",
  /** Closes support tickets the reseller left unanswered after support replied. */
  ticketAutoClose: "ticket-auto-close",
  /** Deletes the server log history past 7 days or over its 300 MB cap (admin "Registros"). */
  serverLogRetention: "server-log-retention",
  /** Reads the marketplace's tracking of parcels still on their way. */
  shipmentTracking: "shipment-tracking",
  /** Reads each Mercado Livre store's open and recent claims again (safety net for notifications). */
  marketplaceClaimSweep: "marketplace-claim-sweep",
  /** Reads each Mercado Livre store's waiting buyer questions again (safety net for notifications). */
  buyerQuestionSweep: "buyer-question-sweep",
  /** Forwards a paid order to its suppliers on its own and e-mails them (item 21.b, flagged). */
  orderAutoForward: "order-auto-forward",
  /** Sends queued e-mail and push notifications to people (item 25). */
  notificationDelivery: "notification-delivery",
  /** The "new message" e-mail held back to the end of its 15-minute window (item 5). */
  orderMessageFollowUp: "order-message-follow-up",
  /** Creates in the supplier's ERP (Bling) the products it does not have yet. */
  erpCatalogExport: "erp-catalog-export",
  /** Reads the supplier's ERP catalog for an import, reporting progress (minutes for 400+). */
  erpCatalogRead: "erp-catalog-read",
  /** Keeps the stock of ERP-linked products equal to the ERP's (notifications and a 15-min check). */
  erpStockSync: "erp-stock-sync",
  /** Issues the NF-e of new parcels through the supplier's ERP and follows SEFAZ's answer. */
  erpInvoiceIssue: "erp-invoice-issue",
  /** Reads supplier payments back from Mercado Pago and refunds the ones that are due. */
  supplierPayments: "supplier-payments",
  /** Checks again the suppliers who signed up alone and still wait for approval. */
  supplierApproval: "supplier-approval",
  supplierAutoAccept: "supplier-auto-accept",
  /** Checks once a day that each Mercado Livre store does not buy at its supplier's address. */
  buyerAddressCheck: "buyer-address-check",
  /** Reads Mercado Livre's fees again once a month and pauses the listings they left at a loss. */
  marketplaceFeeCheck: "marketplace-fee-check",
  /** Zero stock for the listings of a store whose account was deleted, until every one is paused. */
  deletedStorePause: "deleted-store-pause",
  /** Asks each store's marketplace for its recent sales and brings in the ones whose notice was lost. */
  orderCheck: "order-check",
  /** Creates one AI photo or description a reseller asked for on the publish screen. */
  listingAiDraft: "listing-ai-draft",
  /** Ends on the marketplace the publications a reseller deleted, once undo is no longer offered. */
  listingRemoval: "listing-removal",
} as const;

export const publishListingJobSchema = z.object({
  tenantId: z.string().min(1),
  listingTargetId: z.uuid(),
});
export type PublishListingJob = z.infer<typeof publishListingJobSchema>;

/** One AI attempt already reserved by the web app; the worker only runs it. */
export const listingAiDraftJobSchema = z.object({ draftId: z.uuid() });
export type ListingAiDraftJob = z.infer<typeof listingAiDraftJobSchema>;

/** No retries: a failed attempt frees its number and the reseller decides whether to try again. */
export const LISTING_AI_DRAFT_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: 100,
  removeOnFail: 500,
} as const;

/** One supplier's catalog sent to its ERP; a second request while one waits adds nothing. */
export const erpCatalogExportJobSchema = z.object({ supplierId: z.uuid() });
export type ErpCatalogExportJob = z.infer<typeof erpCatalogExportJobSchema>;

export function erpCatalogExportJobId(job: ErpCatalogExportJob): string {
  return `erp-catalog-export-${job.supplierId}`;
}

/** One read of a supplier's ERP catalog; the id ties the job to the read row it fills. */
export const erpCatalogReadJobSchema = z.object({ supplierId: z.uuid(), readId: z.uuid() });
export type ErpCatalogReadJob = z.infer<typeof erpCatalogReadJobSchema>;

export function erpCatalogReadJobId(job: ErpCatalogReadJob): string {
  return `erp-catalog-read-${job.readId}`;
}

/** The ERP stock jobs: the periodic round, one supplier's full check, and reads asked by notices. */
export const ERP_STOCK_JOB_NAMES = {
  checkAll: "check-all-erp-stock",
  checkSupplier: "check-erp-stock",
  refreshSupplier: "refresh-erp-stock",
  /** Posts to Bling the stock exits of sales whose NF-e did not go through SellBridge. */
  postExits: "post-erp-stock-exits",
} as const;

export const erpStockSupplierJobSchema = z.object({ supplierId: z.uuid() });
export type ErpStockSupplierJob = z.infer<typeof erpStockSupplierJobSchema>;

/** Notices of one supplier arriving within this window are read together, in one request. */
export const ERP_STOCK_REFRESH_WINDOW_IN_MS = 5_000;

export const ERP_STOCK_JOB_OPTIONS = { removeOnComplete: 100, removeOnFail: 500 } as const;

/** A supplier's full check waiting in the queue is not added twice by the next round. */
export function erpStockCheckJobId(job: ErpStockSupplierJob): string {
  return `erp-stock-check-${job.supplierId}`;
}

/**
 * One read per supplier and notice window: repeats inside the window add nothing, and a notice
 * arriving while that read runs gets the next window's read, so none waits for the 15-min check.
 *
 * @throws {RangeError} When `nowInMs` is not a finite number.
 */
export function erpStockRefreshJobId(job: ErpStockSupplierJob, nowInMs: number): string {
  if (!Number.isFinite(nowInMs)) {
    throw new RangeError(`nowInMs must be finite, got ${nowInMs}`);
  }
  const window = Math.floor(nowInMs / ERP_STOCK_REFRESH_WINDOW_IN_MS);
  return `erp-stock-refresh-${job.supplierId}-${window}`;
}

export const webhookEventJobSchema = z.object({
  webhookEventId: z.uuid(),
});

/**
 * A reconnected store's sales since it lost its access, read from the marketplace. It runs on the
 * webhook queue: notifications about a store without access are closed on arrival instead of
 * waiting for the reconnection, so this is how those sales come in.
 */
/** Rounds one reconnection may take: 100 rounds read up to 100,000 orders and 50,000 events. */
export const MAX_CATCH_UP_ROUNDS = 100;

export const storeOrderCatchUpJobSchema = z.object({
  storeConnectionId: z.uuid(),
  since: z.iso.datetime(),
  /** A later round: where the order read stopped; the held events still start at `since`. */
  resumeFrom: z.iso.datetime().optional(),
  /** A later round whose orders were all read: only held events are left. */
  ordersDone: z.boolean().optional(),
  round: z.number().int().min(1).max(MAX_CATCH_UP_ROUNDS).optional(),
});
export type StoreOrderCatchUpJob = z.infer<typeof storeOrderCatchUpJobSchema>;

/**
 * One catch-up per reconnection: reconnecting twice from the same point adds nothing.
 *
 * @throws {Error} When `since` is not a readable date, instead of an id ending in `NaN`.
 */
export function storeOrderCatchUpJobId(job: StoreOrderCatchUpJob): string {
  const sinceInMs = Date.parse(job.since);
  if (Number.isFinite(sinceInMs)) {
    const base = `order-catch-up-${job.storeConnectionId}-${sinceInMs}`;
    return job.round === undefined ? base : `${base}-round-${job.round}`;
  }

  throw new Error(`Invalid store order catch-up start date: ${JSON.stringify(job.since)}`);
}

/** One store's periodic order check (docs/decisions/2026-11-19-conferencia-periodica-de-pedidos.md). */
export const orderCheckJobSchema = z.object({
  storeConnectionId: z.uuid(),
  /** Start of the sales read: two days back, or the store's connection when it is newer. */
  from: z.iso.datetime(),
});
export type OrderCheckJob = z.infer<typeof orderCheckJobSchema>;

/** One check per store at a time: a run never stacks onto a check still waiting or running. */
export function orderCheckJobId(job: Pick<OrderCheckJob, "storeConnectionId">): string {
  return `order-check-${job.storeConnectionId}`;
}

/** A refused read (rate limit, outage) is tried again a little later, three times in all. */
export const ORDER_CHECK_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: 100,
  removeOnFail: 1000,
} as const;

export const autoForwardJobSchema = z.object({ orderId: z.uuid() });

/**
 * Mercado Livre creates the sale's parcel (and its address) minutes after payment: 6 attempts
 * from 1 min apart, doubling, wait about half an hour before the order is left to the reseller.
 */
export const AUTO_FORWARD_JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const;

/** One job per order: repeated "paid" notifications of the same sale add nothing. */
export function autoForwardJobId(orderId: string): string {
  return `auto-forward-${orderId}`;
}

/**
 * A new job each time the reseller ties a product: the first job of the order is kept after it
 * ends, so reusing its id would add nothing. Forwarding twice is still impossible, because the
 * worker checks the order again and the forward itself refuses an order already forwarded.
 */
/**
 * The reseller usually ties the product inside the forward form and goes on to forward it: the
 * worker waits long enough not to forward it under her, and still goes if she leaves.
 */
export const AUTO_FORWARD_AFTER_LINK_DELAY_IN_MS = 5 * 60_000;

export function autoForwardAfterLinkJobId(orderId: string, linkedAt: Date): string {
  return `auto-forward-${orderId}-linked-${linkedAt.getTime()}`;
}

/** A new job when the marketplace keeps a sale the buyer asked to cancel: the first one waited. */
export function autoForwardAfterDecisionJobId(orderId: string, decidedAt: Date): string {
  return `auto-forward-${orderId}-decided-${decidedAt.getTime()}`;
}

/**
 * A new job when the store reconnects: the order's first one may have given up for lack of access,
 * and it is kept after it ends. Forwarding twice stays impossible, as for a product tied later.
 */
export function autoForwardAfterReconnectionJobId(orderId: string, reconnectedAt: Date): string {
  return `auto-forward-${orderId}-reconnected-${reconnectedAt.getTime()}`;
}

/** Publishing retries: 5 attempts with exponential backoff starting at 5 s. */
export const PUBLISH_JOB_ATTEMPTS = 5;
export const PUBLISH_BACKOFF_MILLISECONDS = 5_000;

export const PUBLISH_JOB_OPTIONS = {
  attempts: PUBLISH_JOB_ATTEMPTS,
  backoff: { type: "exponential", delay: PUBLISH_BACKOFF_MILLISECONDS },
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const;

/**
 * Every request for a stock and price sync, from the web and from the worker. One sync reads
 * every target that changed, so requests made while one is waiting add nothing; requests made
 * while one runs keep exactly one follow-up (it may have read the stock before them). Without
 * this, a marketplace outage that slows each run to hours piles up a job per order in Redis.
 */
export const STOCK_SYNC_JOB_NAME = "sync-stock-and-price";
export const STOCK_SYNC_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential", delay: 5000 },
  removeOnComplete: 100,
  removeOnFail: 1000,
  deduplication: { id: "stock-price-sync-request", keepLastIfActive: true },
} as const;

/** The job of one stored marketplace event, in the webhook events queue. */
export const WEBHOOK_EVENT_JOB_NAME = "webhook";
/** A reconnected store's catch-up of missed sales, in the same queue but with no stored event. */
export const STORE_ORDER_CATCH_UP_JOB_NAME = "order-catch-up";
/** The return deadlines round, sharing the ticket queue: both are slow sweeps of deadlines. */
export const RETURN_DEADLINES_JOB_NAME = "close-overdue-returns";
/** The resellers' label files past their time, in the queue that cleans the server logs. */
export const LABEL_FILE_RETENTION_JOB_NAME = "delete-finished-label-files";

/**
 * Webhook processing: marketplaces expect a quick 200, the real work is retried here.
 * 8 attempts with exponential backoff from 30 s cover about an hour of marketplace outage;
 * past that, the worker's sweeper re-enqueues events still unprocessed.
 */
export const WEBHOOK_JOB_ATTEMPTS = 8;
export const WEBHOOK_BACKOFF_MILLISECONDS = 30_000;

export const WEBHOOK_JOB_OPTIONS = {
  attempts: WEBHOOK_JOB_ATTEMPTS,
  backoff: { type: "exponential", delay: WEBHOOK_BACKOFF_MILLISECONDS },
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const;

/** The subset of a BullMQ queue used to look jobs up (kept structural: no bullmq here). */
export interface JobLookup {
  getJob(
    jobId: string,
  ): Promise<{ getState(): Promise<string>; remove(): Promise<void> } | undefined>;
}

/** The subset of a BullMQ queue used to enqueue webhook events. */
export interface WebhookEventQueue extends JobLookup {
  add(
    name: string,
    data: { webhookEventId: string },
    options: typeof WEBHOOK_JOB_OPTIONS & { jobId: string },
  ): Promise<unknown>;
}

/**
 * Removes a finished job so its id can be reused; false when a live job already holds the id.
 * BullMQ keeps a finished job's id (removeOnComplete/removeOnFail) and silently ignores a new
 * job with that id.
 */
export async function releaseFinishedJob(queue: JobLookup, jobId: string): Promise<boolean> {
  const existing = await queue.getJob(jobId);
  if (!existing) {
    return true;
  }
  const state = await existing.getState();
  if (state !== "completed" && state !== "failed") {
    return false;
  }
  await existing.remove();
  return true;
}

/**
 * Enqueues the processing of a stored webhook event, using the event id as job id so copies
 * collapse into one job. BullMQ silently ignores a new job whose id is still kept as completed
 * or failed, so a finished job is removed first: an event that exhausted its retries can run
 * again. A waiting, delayed or active job is left alone.
 */
export async function enqueueWebhookEventJob(
  queue: WebhookEventQueue,
  webhookEventId: string,
): Promise<void> {
  const released = await releaseFinishedJob(queue, webhookEventId);
  if (!released) {
    return;
  }
  await queue.add(WEBHOOK_EVENT_JOB_NAME, withTraceIdField({ webhookEventId }), {
    ...WEBHOOK_JOB_OPTIONS,
    jobId: webhookEventId,
  });
}

/** The subset of a BullMQ queue used to enqueue a reconnected store's catch-up. */
export interface StoreOrderCatchUpQueue extends JobLookup {
  add(
    name: string,
    data: StoreOrderCatchUpJob,
    options: typeof WEBHOOK_JOB_OPTIONS & { jobId: string },
  ): Promise<unknown>;
}

/**
 * Enqueues a reconnected store's catch-up. A store first connected less than a month ago asks
 * from the same point on every reconnection, so the id repeats: a finished job with it is removed
 * first, or BullMQ would silently drop a later reconnection's catch-up (and one that ran out of
 * attempts could never run again). A waiting or active one already covers the reconnection.
 *
 * @throws {ZodError} When the job does not match `storeOrderCatchUpJobSchema`.
 */
export async function enqueueStoreOrderCatchUpJob(
  queue: StoreOrderCatchUpQueue,
  job: StoreOrderCatchUpJob,
): Promise<void> {
  const catchUp = storeOrderCatchUpJobSchema.parse(job);
  const jobId = storeOrderCatchUpJobId(catchUp);
  const released = await releaseFinishedJob(queue, jobId);
  if (released) {
    await queue.add(STORE_ORDER_CATCH_UP_JOB_NAME, withTraceIdField(catchUp), {
      ...WEBHOOK_JOB_OPTIONS,
      jobId,
    });
  }
}

/** The part of a BullMQ queue a health probe needs: its Redis connection. */
export interface RedisBackedQueue {
  getBackend(): { client: Promise<{ runCommand(name: string, args: string[]): Promise<unknown> }> };
}

/** Health probe (item 32.d): PING through the connection the queue already holds. */
export async function pingQueueConnection(queue: RedisBackedQueue): Promise<boolean> {
  const client = await queue.getBackend().client;
  // BullMQ runs `client[name](...args)`: the ioredis method name, lowercase ("PING" is not one).
  return (await client.runCommand("ping", [])) === "PONG";
}

export const orderMessageFollowUpJobSchema = z.object({
  shipmentId: z.uuid(),
  author: z.enum(["reseller", "supplier"]),
});
export type OrderMessageFollowUpJob = z.infer<typeof orderMessageFollowUpJobSchema>;

/**
 * One job per parcel, author and window end: every message held back in the same window asks for
 * the same job, and BullMQ keeps only the first.
 */
export function orderMessageFollowUpJobId(job: OrderMessageFollowUpJob, runAt: Date): string {
  return `order-message-${job.shipmentId}-${job.author}-${runAt.getTime()}`;
}

/**
 * The listings of a store whose account is being deleted. The store's rows are deleted right
 * after, so the job carries what pausing needs: the access token stays encrypted, as in the
 * database, and leaves Redis with the job (`DELETED_STORE_PAUSE_JOB_OPTIONS`).
 */
export const deletedStorePauseJobSchema = z.object({
  tenantId: z.string().min(1),
  storeConnectionId: z.uuid(),
  marketplace: z.enum([...MARKETPLACES, "mock"]),
  externalShopId: z.string().min(1),
  accessTokenEnc: z.string().min(1),
  listings: z
    .array(z.object({ externalId: z.string().min(1), priceCents: z.number().int().min(0) }))
    .min(1),
});
export type DeletedStorePauseJob = z.infer<typeof deletedStorePauseJobSchema>;

/**
 * One job per store: a deletion asked again while the first job waits adds nothing. No colon:
 * BullMQ refuses a custom id with one.
 */
export function deletedStorePauseJobId(job: Pick<DeletedStorePauseJob, "storeConnectionId">) {
  return `deleted-store-pause-${job.storeConnectionId}`;
}

/**
 * Retries for about two hours (1, 2, 4 … 64 minutes apart), inside the access token's lifetime
 * (4 hours at Shopee, 6 at Mercado Livre), since a deleted store's token is never refreshed. The
 * job is removed when it ends either way, so the token does not outlive it; a final failure
 * reaches the admin Problemas page. The first run waits a minute, so a stock round already
 * running when the account goes cannot put stock back after the zero.
 */
export const DELETED_STORE_PAUSE_JOB_OPTIONS = {
  delay: 60_000,
  attempts: 8,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

/** One deletion of one publication; the database says which of its stores are due. */
export const listingRemovalJobSchema = z.object({
  tenantId: z.string().min(1),
  listingId: z.uuid(),
  requestedAt: z.iso.datetime(),
});
export type ListingRemovalJob = z.infer<typeof listingRemovalJobSchema>;

/** A new id per request, so asking again after a refusal is not swallowed by the earlier job. */
export function listingRemovalJobId(job: ListingRemovalJob): string {
  return `listing-removal-${job.listingId}-${Date.parse(job.requestedAt)}`;
}

/**
 * Runs a little after the undo window closes. A marketplace that does not answer is asked again
 * for about half an hour (30 s, 1, 2, 4, 8 and 16 minutes apart) before the deletion is given up.
 */
export const LISTING_REMOVAL_JOB_OPTIONS = {
  delay: LISTING_REMOVAL_UNDO_WINDOW_IN_MS + 2_000,
  attempts: 7,
  backoff: { type: "exponential", delay: 30_000 },
  removeOnComplete: 100,
  removeOnFail: 500,
} as const;

export const ORDER_MESSAGE_FOLLOW_UP_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 30_000 },
  removeOnComplete: { age: 24 * 3600 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;
