import { describe, expect, it, vi } from "vitest";
import { createExpiringCache } from "./expiring-cache.ts";

const ONE_MINUTE_IN_MS = 60_000;
const NOON_IN_MS = Date.UTC(2026, 11, 6, 12);

function loaderOf<TValue>(value: TValue) {
  return vi.fn<() => Promise<TValue>>(async () => value);
}

describe("createExpiringCache", () => {
  it("returns the kept value without loading again while it is valid", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });
    const first = loaderOf("first");
    const second = loaderOf("second");

    await cache.read("tree", NOON_IN_MS, first);
    const value = await cache.read("tree", NOON_IN_MS + ONE_MINUTE_IN_MS - 1, second);

    expect(value).toBe("first");
    expect(second).not.toHaveBeenCalled();
  });

  it("loads again once the kept value expires", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });

    await cache.read("tree", NOON_IN_MS, loaderOf("first"));
    const value = await cache.read("tree", NOON_IN_MS + ONE_MINUTE_IN_MS, loaderOf("second"));

    expect(value).toBe("second");
  });

  it("keeps one value per key", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });

    await cache.read("shop-1", NOON_IN_MS, loaderOf("first"));
    const value = await cache.read("shop-2", NOON_IN_MS, loaderOf("second"));

    expect(value).toBe("second");
  });

  it("drops the oldest key when a new one passes the limit", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });
    const reloadOldest = loaderOf("a again");
    const reloadNewer = loaderOf("b again");
    await cache.read("a", NOON_IN_MS, loaderOf("a"));
    await cache.read("b", NOON_IN_MS, loaderOf("b"));

    await cache.read("c", NOON_IN_MS, loaderOf("c"));
    await cache.read("b", NOON_IN_MS, reloadNewer);
    await cache.read("a", NOON_IN_MS, reloadOldest);

    expect(reloadNewer).not.toHaveBeenCalled();
    expect(reloadOldest).toHaveBeenCalledTimes(1);
  });

  it("shares one load among callers asking for the same key at the same time", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });
    const load = loaderOf("tree");

    const values = await Promise.all([
      cache.read("tree", NOON_IN_MS, load),
      cache.read("tree", NOON_IN_MS, load),
      cache.read("tree", NOON_IN_MS, load),
    ]);

    expect(values).toEqual(["tree", "tree", "tree"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not keep a load that failed", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });
    const failing = vi.fn<() => Promise<string>>(async () => {
      throw new Error("Shopee is down");
    });

    await expect(cache.read("tree", NOON_IN_MS, failing)).rejects.toThrow("Shopee is down");
    const value = await cache.read("tree", NOON_IN_MS, loaderOf("tree"));

    expect(value).toBe("tree");
  });

  it("loads again after the key is forgotten", async () => {
    const cache = createExpiringCache<string>({ maxEntries: 2, ttlInMs: ONE_MINUTE_IN_MS });
    await cache.read("tree", NOON_IN_MS, loaderOf("first"));

    cache.forget("tree");
    const value = await cache.read("tree", NOON_IN_MS, loaderOf("second"));

    expect(value).toBe("second");
  });
});
