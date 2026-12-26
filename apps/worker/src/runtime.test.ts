import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";
import {
  ERP_STOCK_JOB_NAMES,
  LABEL_FILE_RETENTION_JOB_NAME,
  QUEUE_NAMES,
  RETURN_DEADLINES_JOB_NAME,
  STOCK_SYNC_JOB_NAME,
} from "@sellbridge/shared/queues";
import { schema } from "@sellbridge/database";
import { Queue } from "bullmq";
import { and, eq, gte } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPIRED_STORE_RECOVERY_JOB } from "./processors/expired-store-recovery.ts";
import { LEFTOVER_COVER_LISTINGS_JOB } from "./processors/leftover-cover-listings.ts";
import {
  ORDER_CHECK_DISPATCH_INTERVAL_IN_MS,
  ORDER_CHECK_DISPATCH_JOB,
} from "./processors/order-check.ts";
import { PLAN_CHARGES_EVERY_IN_MS, PLAN_CHARGES_JOB } from "./processors/plan-charges.ts";
import {
  PLATFORM_FEE_CHECK_EVERY_IN_MS,
  PLATFORM_FEE_CHECK_JOB,
} from "./processors/platform-fee-check.ts";
import { createWorkerTestEnvironment } from "./testing/fixtures.ts";

/**
 * The worker uses the real queue names, so it runs on a Redis database of its own: wiping it
 * before each start can never touch the jobs of a local worker on the default database.
 */
const WIRING_REDIS_DATABASE = 15;
const STARTUP_TIMEOUT_IN_MS = 30_000;
/** Above the runtime's 25-second shutdown grace, so a slow close fails here and not by timeout. */
const SHUTDOWN_TIMEOUT_IN_MS = 30_000;
const TEST_TIMEOUT_IN_MS = 90_000;

const MINUTE_IN_MS = 60 * 1000;
const HOUR_IN_MS = 60 * MINUTE_IN_MS;

loadRootEnvironmentFile();
const baseRedisUrl = process.env.REDIS_URL;
if (baseRedisUrl === undefined || baseRedisUrl === "") {
  throw new Error("REDIS_URL é obrigatória para o teste de ligação do worker");
}
const redisUrl = new URL(baseRedisUrl);
redisUrl.pathname = `/${WIRING_REDIS_DATABASE}`;
const connection = { url: redisUrl.href, maxRetriesPerRequest: null };

async function findFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") {
    throw new Error("Could not read the port of the probe server");
  }
  return address.port;
}

const healthPort = await findFreePort();
// The worker's environment module reads these once, on import: set them before importing it.
process.env.REDIS_URL = connection.url;
process.env.WORKER_HEALTH_PORT = String(healthPort);
process.env.APP_URL ??= "http://localhost:3000";
process.env.TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
const { startWorker } = await import("./runtime.ts");

const allQueueNames = Object.values(QUEUE_NAMES);
const queues = allQueueNames.map((name) => new Queue(name, { connection }));

function queueNamed(name: string): Queue {
  const queue = queues.find((candidate) => candidate.name === name);
  if (queue === undefined) {
    throw new Error(`No test queue named ${name}`);
  }
  return queue;
}

/** Every recurring job `scheduleQueues` sets up: queue, scheduler id and interval. */
const EXPECTED_SCHEDULES = [
  [QUEUE_NAMES.stockPriceSync, STOCK_SYNC_JOB_NAME, 15 * MINUTE_IN_MS],
  [QUEUE_NAMES.webhookDelivery, "deliver-outbound-webhooks", 10 * 1000],
  [QUEUE_NAMES.notificationDelivery, "deliver-notifications", 10 * 1000],
  [QUEUE_NAMES.publishRecovery, "recover-publications", 5 * MINUTE_IN_MS],
  [QUEUE_NAMES.publishRecovery, "publish-store-setup-profiles", MINUTE_IN_MS],
  [QUEUE_NAMES.publishRecovery, "create-store-setup-discounts", MINUTE_IN_MS],
  [QUEUE_NAMES.publishRecovery, "recover-listing-removals", MINUTE_IN_MS],
  [QUEUE_NAMES.publishRecovery, "track-store-setup-progress", 10_000],
  [QUEUE_NAMES.publishRecovery, "deliver-partner-webhooks", 5_000],
  [QUEUE_NAMES.webhookEventSweep, "sweep-unprocessed-webhook-events", 5 * MINUTE_IN_MS],
  [QUEUE_NAMES.webhookEventSweep, "prune-webhook-events", HOUR_IN_MS],
  [QUEUE_NAMES.ticketAutoClose, "close-idle-tickets", HOUR_IN_MS],
  [QUEUE_NAMES.ticketAutoClose, RETURN_DEADLINES_JOB_NAME, 15 * MINUTE_IN_MS],
  [QUEUE_NAMES.serverLogRetention, "prune-server-logs", HOUR_IN_MS],
  [QUEUE_NAMES.serverLogRetention, LABEL_FILE_RETENTION_JOB_NAME, HOUR_IN_MS],
  [QUEUE_NAMES.supplierApproval, "check-pending-suppliers", 15 * MINUTE_IN_MS],
  [QUEUE_NAMES.supplierAutoAccept, "accept-released-shipments", MINUTE_IN_MS],
  [QUEUE_NAMES.tokenRefresh, "refresh-expiring-tokens", 10 * MINUTE_IN_MS],
  [QUEUE_NAMES.shipmentTracking, "track-shipments", 30 * MINUTE_IN_MS],
  [QUEUE_NAMES.orderCheck, ORDER_CHECK_DISPATCH_JOB, ORDER_CHECK_DISPATCH_INTERVAL_IN_MS],
  [QUEUE_NAMES.marketplaceClaimSweep, "sweep-marketplace-claims", 24 * HOUR_IN_MS],
  [QUEUE_NAMES.buyerQuestionSweep, "sweep-buyer-questions", 30 * MINUTE_IN_MS],
  [QUEUE_NAMES.erpInvoiceIssue, "issue-erp-invoices", 2 * MINUTE_IN_MS],
  [QUEUE_NAMES.erpStockSync, ERP_STOCK_JOB_NAMES.checkAll, 15 * MINUTE_IN_MS],
  [QUEUE_NAMES.erpStockSync, ERP_STOCK_JOB_NAMES.postExits, MINUTE_IN_MS],
  [QUEUE_NAMES.supplierPayments, "reconcile-supplier-payments", 5 * MINUTE_IN_MS],
  [QUEUE_NAMES.supplierPayments, PLATFORM_FEE_CHECK_JOB, PLATFORM_FEE_CHECK_EVERY_IN_MS],
  [QUEUE_NAMES.supplierPayments, PLAN_CHARGES_JOB, PLAN_CHARGES_EVERY_IN_MS],
  [QUEUE_NAMES.buyerAddressCheck, "check-buyer-addresses", HOUR_IN_MS],
  // 4 am in Brazil on days 1 to 3: a calendar date, not an interval.
  [QUEUE_NAMES.marketplaceFeeCheck, "check-marketplace-fees", "0 4 1-3 * * America/Sao_Paulo"],
] as const;

async function readSchedules(): Promise<string[]> {
  const perQueue = await Promise.all(
    queues.map(async (queue) => {
      const schedulers = await queue.getJobSchedulers();
      return schedulers.map(
        ({ key, every, pattern, tz }) => `${queue.name} ${key} ${every ?? `${pattern} ${tz}`}`,
      );
    }),
  );
  return perQueue.flat().toSorted();
}

async function queuesWithoutWorker(): Promise<string[]> {
  const counts = await Promise.all(
    queues.map(async (queue) => ({ name: queue.name, workers: await queue.getWorkersCount() })),
  );
  return counts.filter((count) => count.workers === 0).map((count) => count.name);
}

async function queuesWithWorker(): Promise<string[]> {
  const idle = new Set(await queuesWithoutWorker());
  return allQueueNames.filter((name) => !idle.has(name));
}

interface RunningWorker {
  /** Runs the worker's own SIGTERM handler and resolves once it asked to exit. */
  shutdown: () => Promise<void>;
}

let running: RunningWorker | null = null;
/** Stands in for `process.exit`, so the worker's shutdown only records its exit code. */
const exitSpy = vi.fn<(code?: number | string | null) => void>();
const realExit: unknown = Reflect.get(process, "exit");
Reflect.set(process, "exit", exitSpy);
/** The worker writes its logs and problems to the test database; they are removed at the end. */
const testStartedAt = new Date();
const testEnvironment = createWorkerTestEnvironment();

/**
 * Starts the real worker. Its shutdown handlers are taken off the process and called by the test,
 * so no signal reaches the test runner and `process.exit` only records the exit code.
 */
async function startTestWorker(): Promise<RunningWorker> {
  const sigtermBefore = new Set(process.listeners("SIGTERM"));
  const sigintBefore = new Set(process.listeners("SIGINT"));

  await startWorker(testEnvironment.connectors);

  const sigterm = process.listeners("SIGTERM").filter((listener) => !sigtermBefore.has(listener));
  for (const listener of process.listeners("SIGINT")) {
    if (!sigintBefore.has(listener)) process.removeListener("SIGINT", listener);
  }
  for (const listener of sigterm) process.removeListener("SIGTERM", listener);
  expect(sigterm).toHaveLength(1);
  return {
    shutdown: async () => {
      exitSpy.mockClear();
      for (const listener of sigterm) listener("SIGTERM");
      await vi.waitFor(() => expect(exitSpy).toHaveBeenCalled(), {
        timeout: SHUTDOWN_TIMEOUT_IN_MS,
      });
    },
  };
}

beforeEach(async () => {
  // Leftover schedulers from an earlier run would hide one the worker no longer sets up.
  await Promise.all(queues.map(async (queue) => queue.obliterate({ force: true })));
});

afterEach(async () => {
  const worker = running;
  running = null;
  if (worker !== null) await worker.shutdown();
});

afterAll(async () => {
  await Promise.all(queues.map(async (queue) => queue.obliterate({ force: true })));
  await Promise.all(queues.map(async (queue) => queue.close()));
  // Other test files measure the log history: the worker's own entries must not stay behind.
  const { database } = testEnvironment;
  await database
    .delete(schema.serverLogs)
    .where(
      and(eq(schema.serverLogs.service, "worker"), gte(schema.serverLogs.loggedAt, testStartedAt)),
    );
  await database
    .delete(schema.problemEvents)
    .where(
      and(
        eq(schema.problemEvents.service, "worker"),
        gte(schema.problemEvents.firstSeenAt, testStartedAt),
      ),
    );
  await database.$client.end({ timeout: 5 });
  Reflect.set(process, "exit", realExit);
});

describe("startWorker", () => {
  it(
    "starts a worker for every queue",
    async () => {
      running = await startTestWorker();

      await vi.waitFor(async () => expect(await queuesWithoutWorker()).toEqual([]), {
        timeout: STARTUP_TIMEOUT_IN_MS,
      });
    },
    TEST_TIMEOUT_IN_MS,
  );

  it(
    "schedules every recurring job with its interval",
    async () => {
      const expected = EXPECTED_SCHEDULES.map(
        ([queue, id, every]) => `${queue} ${id} ${every}`,
      ).toSorted();

      running = await startTestWorker();

      expect(await readSchedules()).toEqual(expected);
    },
    TEST_TIMEOUT_IN_MS,
  );

  it.each([EXPIRED_STORE_RECOVERY_JOB, LEFTOVER_COVER_LISTINGS_JOB])(
    "queues %s once, under its fixed id",
    async (name) => {
      running = await startTestWorker();

      const job = await queueNamed(QUEUE_NAMES.tokenRefresh).getJob(name);
      expect(job?.name).toBe(name);
      expect(job?.opts.attempts).toBe(3);
    },
    TEST_TIMEOUT_IN_MS,
  );

  it(
    "answers the health check as available",
    async () => {
      running = await startTestWorker();

      await vi.waitFor(
        async () => {
          const response = await fetch(`http://127.0.0.1:${healthPort}/health`, {
            signal: AbortSignal.timeout(5000),
          });
          expect(response.status).toBe(200);
        },
        { timeout: STARTUP_TIMEOUT_IN_MS },
      );
    },
    TEST_TIMEOUT_IN_MS,
  );

  it(
    "closes every worker and exits cleanly on SIGTERM",
    async () => {
      const worker = await startTestWorker();
      await vi.waitFor(async () => expect(await queuesWithWorker()).toEqual(allQueueNames), {
        timeout: STARTUP_TIMEOUT_IN_MS,
      });

      await worker.shutdown();

      expect(exitSpy).toHaveBeenCalledWith(0);
      expect(await queuesWithWorker()).toEqual([]);
    },
    TEST_TIMEOUT_IN_MS,
  );
});
