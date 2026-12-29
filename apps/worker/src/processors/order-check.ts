import {
  findSaleRefusal,
  findConnectedStoreById,
  findStoreOrderStatuses,
  listOrderCheckStores,
  type OrderCheckStore,
} from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  isFinalMarketplaceAnswer,
  type MarketplaceConnector,
  type MarketplaceId,
  type MarketplaceOrder,
  type MarketplaceOrderBatch,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { userMessageOr } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { type OrderCheckJob, QUEUE_NAMES } from "@sellbridge/shared/queues";
import { endOrderReviews, recordBatchReviews } from "../lib/order-reviews.ts";
import {
  decryptStoreCredentials,
  handleStoreAuthError,
  storeRateKey,
} from "../lib/store-access.ts";
import type { UnchangedReads } from "../lib/unchanged-reads.ts";
import {
  type OrderIntakeDependencies,
  requestAutoForwardSafely,
  saveMarketplaceOrder,
} from "./order-intake.ts";

/**
 * The periodic order check (docs/decisions/2026-11-19-conferencia-periodica-de-pedidos.md): every
 * 15 minutes each store's recent sales are read from its marketplace, and the ones SellBridge
 * lacks come in the way a notification brings them (`fetchOrder` and `saveMarketplaceOrder`).
 */

/** Mercado Livre keeps lost notifications two days (`missed_feeds`); the check reads as far back. */
export const ORDER_CHECK_WINDOW_IN_MS = 48 * 60 * 60 * 1000;
/** A sale this recent may still have its notification on the way: the next run looks again. */
export const NOTICE_GRACE_IN_MS = 2 * 60 * 1000;
/** Stores are checked one after the other at this pace: the marketplace quota is per app. */
export const STORE_SPACING_IN_MS = 3000;
/** Reads of 1000 sales per store and run; a store past 5000 sales in two days is reported. */
const MAX_READS_PER_STORE = 5;
/**
 * Reads of one sale whose marketplace state cannot be recorded here (Shopee says shipped while the
 * supplier has not dispatched it yet) before the check stops spending the store quota on it.
 */
export const MAX_UNCHANGED_READS = 3;

/** Marketplaces whose orders are checked alongside their notices. */
export const ORDER_CHECK_MARKETPLACES: readonly MarketplaceId[] = ["mercado_livre", "shopee"];

/** Job name of the run that spreads the stores' checks. */
export const ORDER_CHECK_DISPATCH_JOB = "check-store-orders";

/** How often the run that spreads the stores' checks repeats. */
export const ORDER_CHECK_DISPATCH_INTERVAL_IN_MS = 15 * 60 * 1000;

type OrderReader = Pick<
  MarketplaceConnector,
  "displayName" | "fetchOrder" | "orderResource" | "listOrders" | "listUpdatedOrders"
>;
export interface OrderCheckDispatchDependencies {
  database: OrderIntakeDependencies["database"];
  connectors: ConnectorRegistry<"orderResource" | "displayName">;
  /** Marketplaces the check visits; one whose connector cannot read an order by number is skipped. */
  marketplaces: readonly MarketplaceId[];
  /** Queues one store's check after a delay; a check of the store still pending is kept instead. */
  enqueue: (job: OrderCheckJob, delayInMs: number) => Promise<void>;
  now?: () => Date;
}

export interface OrderCheckDependencies extends OrderIntakeDependencies {
  connectors: ConnectorRegistry<keyof OrderReader>;
  /** The per-store quota every store job spends (`storeRateKey`). */
  acquireRateLimit: (key: string) => Promise<void>;
  unchangedReads: UnchangedReads;
  now?: () => Date;
}

export type OrderCheckOutcome = "checked" | "store_unavailable" | "access_lost";

function checkableMarketplaces(
  dependencies: Pick<OrderCheckDispatchDependencies, "connectors" | "marketplaces">,
): MarketplaceId[] {
  return dependencies.marketplaces.filter(
    (marketplace) => dependencies.connectors[marketplace].orderResource !== undefined,
  );
}

function reportStoreWithoutAccess(
  connector: Pick<OrderReader, "displayName">,
  store: Pick<OrderCheckStore, "id" | "tenantId" | "shopName">,
): void {
  logger.warn("store.order_check_without_access", {
    reason: `A loja ${store.shopName} (${connector.displayName}) está sem acesso: as vendas dela não são conferidas até a revendedora reconectar a loja.`,
    tenantId: store.tenantId,
    storeConnectionId: store.id,
    queue: QUEUE_NAMES.orderCheck,
    problemKey: `order-check-access:${store.id}`,
  });
}

/**
 * The first run after the worker starts does not know when the previous one ran: it looks back
 * two intervals, so a run missed during a deploy is covered. A repeat only lands on the same
 * Problemas row (the warning has a `problemKey`).
 */
const FIRST_RUN_LOOKBACK_IN_MS = 2 * ORDER_CHECK_DISPATCH_INTERVAL_IN_MS;

/**
 * A store row changes when it loses its access, so a change since the previous run means the loss
 * is new: the warning goes out once instead of every run while the store stays without access.
 * Counting from the previous run itself, not one interval back, keeps a late run from skipping a
 * store that lost its access just after the run before.
 */
function lostAccessSince(store: Pick<OrderCheckStore, "updatedAt">, since: Date): boolean {
  return store.updatedAt.getTime() > since.getTime();
}

/** Two days back, or the store's connection when newer: older sales never had a notification. */
function readStart(store: Pick<OrderCheckStore, "connectedAt">, now: Date): Date {
  const windowStart = now.getTime() - ORDER_CHECK_WINDOW_IN_MS;
  return new Date(Math.max(windowStart, store.connectedAt.getTime()));
}

/**
 * Spreads one check per connected store over the next minutes and reports the stores that lost
 * their access (expired or refused token) on the admin Problemas page, without calling them.
 */
export function createOrderCheckDispatcher(dependencies: OrderCheckDispatchDependencies) {
  let previousRunAt: Date | null = null;
  return async function dispatchOrderChecks(): Promise<{ queued: number; withoutAccess: number }> {
    const now = (dependencies.now ?? (() => new Date()))();
    const changedSince = previousRunAt ?? new Date(now.getTime() - FIRST_RUN_LOOKBACK_IN_MS);
    const stores = await listOrderCheckStores(
      dependencies.database,
      checkableMarketplaces(dependencies),
    );
    let queued = 0;
    let withoutAccess = 0;
    for (const store of stores) {
      if (store.status !== "connected" || store.accessTokenEnc === null) {
        if (lostAccessSince(store, changedSince)) {
          reportStoreWithoutAccess(dependencies.connectors[store.marketplace], store);
        }
        withoutAccess += 1;
        continue;
      }
      const job = { storeConnectionId: store.id, from: readStart(store, now).toISOString() };
      await dependencies.enqueue(job, queued * STORE_SPACING_IN_MS);
      queued += 1;
    }
    // Only a finished run moves the mark, so stores a failed run skipped are warned about next time.
    previousRunAt = now;
    logger.info("order.check_dispatched", { queued, withoutAccess });
    return { queued, withoutAccess };
  };
}

type CheckedStore = NonNullable<Awaited<ReturnType<typeof findConnectedStoreById>>>;

interface StoreRun {
  readonly dependencies: OrderCheckDependencies;
  readonly store: CheckedStore;
  readonly connector: OrderReader;
  readonly orderResource: (externalOrderId: string) => string;
  readonly credentials: StoreCredentials;
}

/** What the check did with one sale the marketplace listed. */
type SaleOutcome =
  | "known"
  | "left_out"
  | "found"
  | "paid_found"
  | "status_found"
  | "unchanged_by_check"
  | "given_up"
  | "refused";
type LostNotice = "missing" | "payment" | "status";

const SHOPEE_ORDER_PROGRESS: Readonly<Record<string, readonly MarketplaceOrder["status"][]>> = {
  pending: ["shipped", "delivered", "cancelled"],
  paid: ["shipped", "delivered", "cancelled"],
  shipped: ["delivered", "cancelled"],
};

async function spendStoreQuota(run: StoreRun): Promise<void> {
  await run.dependencies.acquireRateLimit(
    storeRateKey({ marketplace: run.store.marketplace, id: run.store.id }),
  );
}

/**
 * Missing here, or still waiting for payment here while the marketplace says paid: either way a
 * notification was lost, and without it the sale never reaches the supplier.
 */
function lostNoticeKind(
  marketplace: MarketplaceId,
  sale: MarketplaceOrder,
  storedStatus: string | undefined,
): LostNotice | null {
  if (storedStatus === undefined) {
    return "missing";
  }

  if (storedStatus === "pending" && sale.status === "paid") {
    return "payment";
  }

  if (
    marketplace === "shopee" &&
    Object.hasOwn(SHOPEE_ORDER_PROGRESS, storedStatus) &&
    SHOPEE_ORDER_PROGRESS[storedStatus]?.includes(sale.status)
  ) {
    return "status";
  }

  return null;
}

function reportFoundSale(
  run: StoreRun,
  sale: { externalOrderId: string; kind: "missing" | "payment" },
): void {
  const channel = run.connector.displayName;
  const reason =
    sale.kind === "missing"
      ? `A venda ${sale.externalOrderId} (${channel}) não entrou pelo aviso e foi trazida pela conferência periódica. Ela já está no SellBridge; se isso se repetir, os avisos do canal podem estar falhando.`
      : `O pagamento da venda ${sale.externalOrderId} (${channel}) não chegou pelo aviso; a conferência periódica atualizou a venda para paga.`;
  logger.warn("order.found_by_check", {
    reason,
    tenantId: run.store.tenantId,
    storeConnectionId: run.store.id,
    externalOrderId: sale.externalOrderId,
    queue: QUEUE_NAMES.orderCheck,
    problemKey: `order-check:${run.store.id}`,
  });
}

/**
 * Reads the sale again as a notification would and saves it. A final refusal of that one sale is
 * reported and the others go on; a failure worth retrying (rate limit, outage, token) fails the job.
 */
async function bringInSale(
  run: StoreRun,
  sale: { externalOrderId: string; storedStatus: string | undefined; kind: LostNotice },
): Promise<SaleOutcome> {
  try {
    await spendStoreQuota(run);
    const readAt = new Date();
    const order = await run.connector.fetchOrder(
      run.credentials,
      run.orderResource(sale.externalOrderId),
    );
    if (
      (sale.kind === "payment" && order.status === "pending") ||
      (sale.kind === "status" &&
        lostNoticeKind(run.store.marketplace, order, sale.storedStatus) === null)
    ) {
      return "unchanged_by_check";
    }

    const saved = await saveMarketplaceOrder(
      run.dependencies,
      run.store,
      { ...order, readAt },
      { storeConnectionId: run.store.id },
    );
    if (saved === null) {
      return "left_out";
    }
    if (saved.status === "created") {
      reportFoundSale(run, { externalOrderId: sale.externalOrderId, kind: "missing" });
      return "found";
    }

    if (saved.previousStatus === "pending" && saved.orderStatus === "paid") {
      reportFoundSale(run, { externalOrderId: sale.externalOrderId, kind: "payment" });
      return "paid_found";
    }

    if (sale.kind === "status" && saved.previousStatus !== saved.orderStatus) {
      return "status_found";
    }

    return "unchanged_by_check";
  } catch (error) {
    if (!isFinalMarketplaceAnswer(error)) {
      throw error;
    }
    logger.error("order.check_sale_refused", {
      reason: `A conferência periódica não conseguiu ler a venda ${sale.externalOrderId} (${run.connector.displayName}): ${userMessageOr(error, "o canal recusou a leitura")}. Confira a venda no painel do canal.`,
      tenantId: run.store.tenantId,
      storeConnectionId: run.store.id,
      externalOrderId: sale.externalOrderId,
      queue: QUEUE_NAMES.orderCheck,
      problemKey: `order-check-refused:${run.store.id}:${sale.externalOrderId}`,
      error,
    });
    return "refused";
  }
}

/** The sale and the two states that differ: a new state on either side starts a new count. */
function unchangedKey(run: StoreRun, sale: MarketplaceOrder, storedStatus: string | undefined) {
  return `${run.store.id}:${sale.externalOrderId}:${storedStatus ?? "none"}:${sale.status}`;
}

/** A newer state the marketplace shows, read again only until it proves it cannot be recorded. */
async function bringInStatus(
  run: StoreRun,
  sale: MarketplaceOrder,
  storedStatus: string | undefined,
): Promise<SaleOutcome> {
  const key = unchangedKey(run, sale, storedStatus);
  if ((await run.dependencies.unchangedReads.count(key)) >= MAX_UNCHANGED_READS) {
    return "given_up";
  }
  const outcome = await bringInSale(run, {
    externalOrderId: sale.externalOrderId,
    storedStatus,
    kind: "status",
  });
  if (outcome === "unchanged_by_check") {
    await run.dependencies.unchangedReads.add(key);
  }
  return outcome;
}

async function isLeftOut(run: StoreRun, sale: MarketplaceOrder): Promise<boolean> {
  const refusal = await findSaleRefusal(run.dependencies.database, {
    storeConnectionId: run.store.id,
    externalOrderId: sale.externalOrderId,
    orderedAt: sale.orderedAt,
  });
  return refusal !== null;
}

/** Compares one read of sales with the store's orders, in one query, and brings in what is lost. */
async function checkSales(
  run: StoreRun,
  sales: readonly MarketplaceOrder[],
  noticeCutoff: Date,
): Promise<SaleOutcome[]> {
  const settled = sales.filter((sale) => sale.orderedAt.getTime() <= noticeCutoff.getTime());
  const stored = await findStoreOrderStatuses(
    run.dependencies.database,
    run.store.id,
    settled.map((sale) => sale.externalOrderId),
  );
  const outcomes: SaleOutcome[] = [];
  // Sequential on purpose: every read shares one store token and its marketplace quota.
  for (const sale of settled) {
    const storedStatus = stored.get(sale.externalOrderId);
    const kind = lostNoticeKind(run.store.marketplace, sale, storedStatus);
    if (kind === null) {
      outcomes.push("known");
      continue;
    }
    // Asked before the read: an old sale that keeps changing would spend the quota on every run.
    if (kind === "missing" && (await isLeftOut(run, sale))) {
      outcomes.push("left_out");
      continue;
    }
    if (kind !== "status") {
      outcomes.push(
        await bringInSale(run, { externalOrderId: sale.externalOrderId, storedStatus, kind }),
      );
      continue;
    }
    outcomes.push(await bringInStatus(run, sale, storedStatus));
  }
  return outcomes;
}

/**
 * Starts and ends the return reviews and the requests to cancel of the orders read, so one whose
 * notice was lost neither pays the supplier during the review nor holds the money or the parcel
 * after it.
 */
async function followOrderReviews(
  run: StoreRun,
  batch: MarketplaceOrderBatch,
  now: Date,
): Promise<void> {
  const { database } = run.dependencies;
  const storeConnectionId = run.store.id;
  const kept = await endOrderReviews(database, batch.orders, { storeConnectionId, now });
  for (const order of kept) {
    await requestAutoForwardSafely(run.dependencies, {
      source: { storeConnectionId },
      store: run.store,
      orderId: order.id,
      decidedAt: now,
    });
  }
  await recordBatchReviews(database, batch, { storeConnectionId, now });
}

/** Reads the store's sales from `from`, a thousand at a time, up to the per-run limit. */
async function checkStoreSales(run: StoreRun, from: Date, now: Date): Promise<SaleOutcome[]> {
  const noticeCutoff = new Date(now.getTime() - NOTICE_GRACE_IN_MS);
  const outcomes: SaleOutcome[] = [];
  let readFrom = from;
  for (let read = 0; read < MAX_READS_PER_STORE; read += 1) {
    await spendStoreQuota(run);
    const batch = await (run.connector.listUpdatedOrders?.(run.credentials, readFrom) ??
      run.connector.listOrders(run.credentials, readFrom));
    outcomes.push(...(await checkSales(run, batch.orders, noticeCutoff)));
    await followOrderReviews(run, batch, now);

    if (batch.resumeFrom === null) {
      return outcomes;
    }

    if (batch.resumeFrom.getTime() <= readFrom.getTime()) {
      // A whole read of sales from one instant: starting there again would never move on.
      break;
    }

    readFrom = batch.resumeFrom;
  }

  logger.error("order.check_incomplete", {
    reason: `A conferência periódica leu até ${MAX_READS_PER_STORE * 1000} vendas da loja e parou antes do fim; as mais novas ficam para os avisos e a próxima conferência.`,
    tenantId: run.store.tenantId,
    storeConnectionId: run.store.id,
    stoppedAt: readFrom.toISOString(),
    queue: QUEUE_NAMES.orderCheck,
    problemKey: `order-check-incomplete:${run.store.id}`,
  });
  return outcomes;
}

function summarize(outcomes: readonly SaleOutcome[]): Record<SaleOutcome, number> {
  const summary: Record<SaleOutcome, number> = {
    known: 0,
    left_out: 0,
    found: 0,
    paid_found: 0,
    status_found: 0,
    unchanged_by_check: 0,
    given_up: 0,
    refused: 0,
  };
  for (const outcome of outcomes) {
    summary[outcome] += 1;
  }
  return summary;
}

/**
 * One store's check: its sales since `job.from`, compared with what SellBridge has. A token the
 * marketplace refuses expires the store and reports it, instead of retrying.
 *
 * @throws {Error} When the store's marketplace cannot read an order by number (never dispatched).
 */
export async function checkStoreOrders(
  dependencies: OrderCheckDependencies,
  job: OrderCheckJob,
): Promise<OrderCheckOutcome> {
  const store = await findConnectedStoreById(dependencies.database, job.storeConnectionId);
  if (store === null || store.accessTokenEnc === null) {
    // Lost its access or disconnected after the run queued it: the next run reports it.
    logger.info("order.check_store_unavailable", { storeConnectionId: job.storeConnectionId });
    return "store_unavailable";
  }
  const connector = dependencies.connectors[store.marketplace];
  const orderResource = connector.orderResource;
  if (orderResource === undefined) {
    throw new Error(`The order check cannot read ${store.marketplace} orders by number`);
  }

  const now = (dependencies.now ?? (() => new Date()))();
  try {
    const credentials = decryptStoreCredentials(dependencies.cipher, {
      externalShopId: store.externalShopId,
      accessTokenEnc: store.accessTokenEnc,
    });
    const run = { dependencies, store, connector, orderResource, credentials };
    const summary = summarize(await checkStoreSales(run, new Date(job.from), now));
    logger.info("order.check_store_done", { storeConnectionId: store.id, ...summary });
    return "checked";
  } catch (error) {
    const access = await handleStoreAuthError(dependencies.database, store, error);
    if (access === "none") {
      throw error;
    }
    // A renewed store is checked again on the next run; an expired one is warned about there, once.
    return "access_lost";
  }
}
