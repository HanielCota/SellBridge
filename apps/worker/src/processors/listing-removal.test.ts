import type { TargetDueForRemoval } from "@sellbridge/database/repositories/listing-removal";
import {
  type EndedListing,
  type EndListingRequest,
  marketplaceAuthError,
  marketplaceError,
} from "@sellbridge/marketplaces";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repository = vi.hoisted(() => ({
  due: [] as TargetDueForRemoval[],
  withOrders: new Set<string>(),
  groupRefusal: null as string | null,
  finished: [] as string[],
  refused: [] as Array<{ targetId: string; reason: string }>,
}));

vi.mock("@sellbridge/shared/logger", () => ({
  logger: {
    info: vi.fn<(event: string, fields?: unknown) => void>(),
    warn: vi.fn<(event: string, fields?: unknown) => void>(),
    error: vi.fn<(event: string, fields?: unknown) => void>(),
  },
}));

vi.mock("@sellbridge/database/repositories/listing-removal", () => ({
  OPEN_ORDER_REFUSAL: "open order",
  targetsDueForRemoval: async () => repository.due,
  listingsWithOpenOrders: async () => repository.withOrders,
  shopeeGroupRemovalRefusal: async () => repository.groupRefusal,
  finishTargetRemoval: async (_database: unknown, target: { targetId: string }) => {
    repository.finished.push(target.targetId);
    return { listingRemoved: false };
  },
  refuseTargetRemoval: async (_database: unknown, targetId: string, reason: string) => {
    repository.refused.push({ targetId, reason });
  },
}));

import { createDatabase } from "@sellbridge/database/client";
import { createListingRemovalProcessor } from "./listing-removal.ts";

// Never connected: the repository is replaced above.
const database = createDatabase("postgres://unused:unused@localhost:1/unused");
const cipher = createTokenCipher(Buffer.alloc(32, 7).toString("base64"));
const TENANT_ID = "tenant-1";
const LISTING_ID = "5b0d6f6c-3a43-4a3e-9d5b-6d1f7f3c2a10";
const REQUESTED_AT = new Date("2026-12-09T14:00:00Z");

function dueTarget(targetId: string, externalId: string | null): TargetDueForRemoval {
  return {
    targetId,
    listingId: LISTING_ID,
    tenantId: TENANT_ID,
    title: "Botinha infantil rosa",
    externalId,
    shopeeGroupId: null,
    removalRequestedAt: REQUESTED_AT,
    store: {
      id: "store-1",
      marketplace: "shopee",
      externalShopId: "shop-1",
      accessTokenEnc: cipher.encrypt("access-token"),
    },
  };
}

function setup(endListing: (request: EndListingRequest) => Promise<EndedListing>) {
  const calls: Array<{ token: string; request: EndListingRequest }> = [];
  const connector = {
    endListing: async (credentials: { accessToken: string }, request: EndListingRequest) => {
      calls.push({ token: credentials.accessToken, request });
      return endListing(request);
    },
  };
  const process = createListingRemovalProcessor({
    database,
    cipher,
    acquireRateLimit: async () => {},
    connectors: {
      mock: connector,
      mercado_livre: connector,
      shopee: connector,
      tiktok_shop: connector,
    },
  });
  return { calls, process };
}

function job(attemptsMade = 0) {
  return {
    data: { tenantId: TENANT_ID, listingId: LISTING_ID, requestedAt: REQUESTED_AT.toISOString() },
    attemptsMade,
    maxAttempts: 7,
  };
}

beforeEach(() => {
  repository.due = [];
  repository.withOrders = new Set();
  repository.groupRefusal = null;
  repository.finished = [];
  repository.refused = [];
});

describe("listing removal", () => {
  it("ends the item on the marketplace with the store's token, then removes it", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([
      {
        token: "access-token",
        request: { externalId: "3000142341", title: "Botinha infantil rosa" },
      },
    ]);
    expect(repository.finished).toEqual(["target-1"]);
  });

  it("removes an item already gone from the marketplace", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { process } = setup(async () => "already_gone");

    await process(job());

    expect(repository.finished).toEqual(["target-1"]);
  });

  it("removes a publication that never reached the marketplace without calling it", async () => {
    repository.due = [dueTarget("target-1", null)];
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([]);
    expect(repository.finished).toEqual(["target-1"]);
  });

  it("does nothing when the deletion was undone", async () => {
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([]);
    expect(repository.finished).toEqual([]);
  });

  it("ignores an obsolete job after the seller undoes and requests deletion again", async () => {
    const newer = new Date(REQUESTED_AT.getTime() + 1000);
    repository.due = [{ ...dueTarget("target-1", "3000142341"), removalRequestedAt: newer }];
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([]);
    expect(repository.finished).toEqual([]);
  });

  it("keeps the publication when a sale arrived during the undo window", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    repository.withOrders = new Set([LISTING_ID]);
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([]);
    expect(repository.refused).toEqual([{ targetId: "target-1", reason: "open order" }]);
  });

  it("skips the marketplace call when another colour protects the shared Shopee item", async () => {
    repository.due = [{ ...dueTarget("target-1", "3000142341"), shopeeGroupId: "group-1" }];
    repository.groupRefusal = "open order";
    const { calls, process } = setup(async () => "deleted");

    await process(job());

    expect(calls).toEqual([]);
    expect(repository.refused).toEqual([{ targetId: "target-1", reason: "open order" }]);
  });

  it("keeps the publication paused with the marketplace's reason when it refuses", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { process } = setup(async () => {
      throw marketplaceError("A Shopee não deixa apagar um anúncio que está em promoção.", {
        retryable: false,
      });
    });

    await process(job());

    expect(repository.refused).toEqual([
      {
        targetId: "target-1",
        reason: "A Shopee não deixa apagar um anúncio que está em promoção.",
      },
    ]);
    expect(repository.finished).toEqual([]);
  });

  it("explains a lost store connection", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { process } = setup(async () => {
      throw marketplaceAuthError();
    });

    await process(job());

    expect(repository.refused[0]?.reason).toContain("Conecte a loja de novo");
  });

  it("asks again later when the marketplace does not answer", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { process } = setup(async () => {
      throw new Error("timeout");
    });

    await expect(process(job())).rejects.toThrow("still has stores to end");
    expect(repository.refused).toEqual([]);
  });

  it("gives up on the last attempt and keeps the publication paused", async () => {
    repository.due = [dueTarget("target-1", "3000142341")];
    const { process } = setup(async () => {
      throw new Error("timeout");
    });

    await process(job(6));

    expect(repository.refused[0]?.reason).toContain("A loja não respondeu");
  });

  it("ends the other stores when one of them refuses", async () => {
    repository.due = [dueTarget("refused", "1"), dueTarget("ended", "2")];
    const { process } = setup(async (request) => {
      if (request.externalId === "1") {
        throw marketplaceError("Recusado.", { retryable: false });
      }
      return "deleted";
    });

    await process(job());

    expect(repository.refused.map((refusal) => refusal.targetId)).toEqual(["refused"]);
    expect(repository.finished).toEqual(["ended"]);
  });
});
