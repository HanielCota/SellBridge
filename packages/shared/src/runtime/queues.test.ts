import { describe, expect, it } from "vitest";
import {
  AUTO_FORWARD_JOB_OPTIONS,
  deletedStorePauseJobId,
  enqueueStoreOrderCatchUpJob,
  enqueueWebhookEventJob,
  erpStockRefreshJobId,
  orderMessageFollowUpJobId,
  pingQueueConnection,
  type StoreOrderCatchUpQueue,
  storeOrderCatchUpJobId,
  WEBHOOK_JOB_OPTIONS,
  type WebhookEventQueue,
} from "./queues.ts";

/** In-memory stand-in for the BullMQ queue: one job per id, as BullMQ keeps them. */
function createFakeQueue(existingState: string | null) {
  const calls = { removed: 0, added: [] as { jobId: string }[] };
  const queue: WebhookEventQueue = {
    getJob: async () => {
      if (existingState === null) {
        return undefined;
      }
      return {
        getState: async () => existingState,
        remove: async () => {
          calls.removed += 1;
        },
      };
    },
    add: async (_name, _data, options) => {
      calls.added.push({ jobId: options.jobId });
    },
  };
  return { queue, calls };
}

describe("enqueueWebhookEventJob", () => {
  it("adds a job keyed by the event id when none exists", async () => {
    const { queue, calls } = createFakeQueue(null);
    await enqueueWebhookEventJob(queue, "event-1");
    expect(calls).toEqual({ removed: 0, added: [{ jobId: "event-1" }] });
  });

  it.each(["failed", "completed"])("replaces a %s job so the event runs again", async (state) => {
    const { queue, calls } = createFakeQueue(state);
    await enqueueWebhookEventJob(queue, "event-2");
    expect(calls).toEqual({ removed: 1, added: [{ jobId: "event-2" }] });
  });

  it.each(["waiting", "delayed", "active"])("leaves a %s job alone", async (state) => {
    const { queue, calls } = createFakeQueue(state);
    await enqueueWebhookEventJob(queue, "event-3");
    expect(calls).toEqual({ removed: 0, added: [] });
  });

  it("retries for about an hour before the sweeper takes over", () => {
    const { attempts, backoff } = WEBHOOK_JOB_OPTIONS;
    const totalWait = Array.from(
      { length: attempts - 1 },
      (_value, index) => backoff.delay * 2 ** index,
    ).reduce((sum, wait) => sum + wait, 0);
    expect(totalWait).toBeGreaterThanOrEqual(60 * 60 * 1000);
  });
});

/** Dispatches like BullMQ's `runCommand`: by ioredis method name, failing on any other. */
function queueAnswering(answer: () => Promise<unknown>) {
  const methods: Record<string, () => Promise<unknown>> = { ping: answer };
  const runCommand = async (name: string) => {
    const method = methods[name];
    if (method === undefined) {
      throw new TypeError("client[name] is not a function");
    }
    return method();
  };
  return { getBackend: () => ({ client: Promise.resolve({ runCommand }) }) };
}

describe("pingQueueConnection", () => {
  it("is healthy only when Redis answers PONG", async () => {
    expect(await pingQueueConnection(queueAnswering(async () => "PONG"))).toBe(true);
    expect(await pingQueueConnection(queueAnswering(async () => "LOADING"))).toBe(false);
  });

  it("lets a connection error reach the health check", async () => {
    const refused = queueAnswering(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(pingQueueConnection(refused)).rejects.toThrow("ECONNREFUSED");
  });
});

describe("storeOrderCatchUpJobId", () => {
  const storeConnectionId = "6bbcac6b-80ef-483d-aa1d-305941d8cb77";

  it("names the job after the store and the start time in milliseconds", () => {
    const job = { storeConnectionId, since: "2026-10-20T00:00:00.000Z" };

    const jobId = storeOrderCatchUpJobId(job);

    expect(jobId).toBe(`order-catch-up-${storeConnectionId}-1792454400000`);
  });

  it("names a later round apart, so it never collides with the round that scheduled it", () => {
    const job = { storeConnectionId, since: "2026-10-20T00:00:00.000Z", round: 2 };

    const jobId = storeOrderCatchUpJobId(job);

    expect(jobId).toBe(`order-catch-up-${storeConnectionId}-1792454400000-round-2`);
  });

  // Regression (review, 29/10/2026): an unreadable start date produced an id ending in "NaN".
  it("throws when the start date cannot be read", () => {
    const job = { storeConnectionId, since: "not-a-date" };

    const build = () => storeOrderCatchUpJobId(job);

    expect(build).toThrow(/catch-up start date/);
  });
});

/** In-memory catch-up queue holding, at most, one job in the given state under any id. */
function createFakeCatchUpQueue(existingState: string | null) {
  const calls = { removed: [] as string[], added: [] as string[] };
  const queue: StoreOrderCatchUpQueue = {
    getJob: async (jobId) => {
      if (existingState === null) {
        return undefined;
      }
      return {
        getState: async () => existingState,
        remove: async () => {
          calls.removed.push(jobId);
        },
      };
    },
    add: async (_name, _data, options) => {
      calls.added.push(options.jobId);
    },
  };
  return { queue, calls };
}

describe("enqueueStoreOrderCatchUpJob", () => {
  const catchUp = {
    storeConnectionId: "6bbcac6b-80ef-483d-aa1d-305941d8cb77",
    since: "2026-10-20T00:00:00.000Z",
  };
  const jobId = "order-catch-up-6bbcac6b-80ef-483d-aa1d-305941d8cb77-1792454400000";

  it("adds the catch-up when no job holds its id", async () => {
    const { queue, calls } = createFakeCatchUpQueue(null);

    await enqueueStoreOrderCatchUpJob(queue, catchUp);

    expect(calls).toEqual({ removed: [], added: [jobId] });
  });

  // Regression (review, 29/10/2026): a store first connected less than a month ago asks from the
  // same point on every reconnection, and BullMQ silently dropped the second catch-up.
  it.each(["completed", "failed"])(
    "replaces a %s catch-up of an earlier reconnection",
    async (state) => {
      const { queue, calls } = createFakeCatchUpQueue(state);

      await enqueueStoreOrderCatchUpJob(queue, catchUp);

      expect(calls).toEqual({ removed: [jobId], added: [jobId] });
    },
  );

  it.each(["waiting", "delayed", "active"])("leaves a %s catch-up alone", async (state) => {
    const { queue, calls } = createFakeCatchUpQueue(state);

    await enqueueStoreOrderCatchUpJob(queue, catchUp);

    expect(calls).toEqual({ removed: [], added: [] });
  });

  it("refuses a job whose start date is not a date", async () => {
    const { queue, calls } = createFakeCatchUpQueue(null);

    const enqueue = enqueueStoreOrderCatchUpJob(queue, { ...catchUp, since: "not-a-date" });

    await expect(enqueue).rejects.toThrow(/since/);
    expect(calls).toEqual({ removed: [], added: [] });
  });
});

describe("erpStockRefreshJobId", () => {
  const job = { supplierId: "00000000-0000-4000-8000-000000000001" };

  it("gives notices inside the same 5-second window one read", () => {
    expect(erpStockRefreshJobId(job, 10_000)).toBe(erpStockRefreshJobId(job, 14_999));
  });

  it("gives a notice in the next window a read of its own", () => {
    expect(erpStockRefreshJobId(job, 15_000)).not.toBe(erpStockRefreshJobId(job, 14_999));
  });

  it("refuses a time that is not a number instead of an id ending in NaN", () => {
    expect(() => erpStockRefreshJobId(job, Number.NaN)).toThrow(RangeError);
  });
});

describe("deletedStorePauseJobId", () => {
  // Regression: BullMQ refused the id (a custom id may hold no colon, or exactly two), so every
  // deletion with live listings stopped.
  it("gives an id BullMQ accepts as a custom job id", () => {
    const id = deletedStorePauseJobId({
      storeConnectionId: "6a2b8c4d-1e3f-4a5b-8c7d-9e0f1a2b3c4d",
    });

    expect(id).not.toContain(":");
  });
});

describe("orderMessageFollowUpJobId", () => {
  const shipmentId = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";
  const runAt = new Date("2026-12-21T15:00:00.000Z");

  // Regression: BullMQ refused the id (a custom id may hold no colon, or exactly two), so the
  // delayed "new message" notice never got scheduled.
  it("gives an id BullMQ accepts as a custom job id", () => {
    const id = orderMessageFollowUpJobId({ shipmentId, author: "supplier" }, runAt);

    expect(id).not.toContain(":");
  });

  it("gives every message of one window the same id and each author its own", () => {
    const supplierId = orderMessageFollowUpJobId({ shipmentId, author: "supplier" }, runAt);
    const sameWindowId = orderMessageFollowUpJobId({ shipmentId, author: "supplier" }, runAt);
    const resellerId = orderMessageFollowUpJobId({ shipmentId, author: "reseller" }, runAt);

    expect(sameWindowId).toBe(supplierId);
    expect(resellerId).not.toBe(supplierId);
  });
});

describe("AUTO_FORWARD_JOB_OPTIONS", () => {
  // Regression (28/12/2026): five attempts waited 15 minutes, half of what was decided.
  it("keeps trying for at least half an hour before the order is left to the reseller", () => {
    const halfAnHourInMs = 30 * 60 * 1000;
    const { attempts, backoff } = AUTO_FORWARD_JOB_OPTIONS;

    const waitsInMs = Array.from(
      { length: attempts - 1 },
      (_, index) => backoff.delay * 2 ** index,
    );

    const totalWaitInMs = waitsInMs.reduce((total, wait) => total + wait, 0);
    expect(totalWaitInMs).toBeGreaterThanOrEqual(halfAnHourInMs);
  });
});
