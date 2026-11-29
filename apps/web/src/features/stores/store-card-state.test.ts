import { describe, expect, it } from "vitest";
import {
  isIdleStore,
  problemMessage,
  sortStoresByUrgency,
  storesTotals,
  type StoreWithActivity,
} from "./store-card-state";

type Facts = Pick<StoreWithActivity, "status" | "lastError" | "activity"> & { id: string };

function store(id: string, overrides: Partial<Facts> = {}): Facts {
  return {
    id,
    status: "connected",
    lastError: null,
    activity: {
      liveListings: 0,
      pausedListings: 0,
      pausedByDisconnection: 0,
      failedListings: 0,
      publishingListings: 0,
      orders: 0,
      revenueCents: 0,
      lastSyncedAt: null,
    },
    ...overrides,
  };
}

function withActivity(id: string, activity: Partial<Facts["activity"]>): Facts {
  const base = store(id);
  return { ...base, activity: { ...base.activity, ...activity } };
}

describe("problemMessage", () => {
  it("uses the marketplace message without its closing period", () => {
    expect(problemMessage("error", "  Token revogado.. ")).toBe("Token revogado");
  });

  it("falls back to a plain sentence when the marketplace said nothing", () => {
    expect(problemMessage("expired", null)).toBe("A autorização da loja expirou");
    expect(problemMessage("disconnected", "   ")).toBe("A loja foi desconectada");
  });
});

describe("isIdleStore", () => {
  it("is idle only while connected with nothing live and nothing failing", () => {
    expect(isIdleStore(store("a"))).toBe(true);
    expect(isIdleStore(withActivity("b", { liveListings: 1 }))).toBe(false);
    expect(isIdleStore(withActivity("c", { failedListings: 1 }))).toBe(false);
    expect(isIdleStore(store("d", { status: "expired" }))).toBe(false);
  });
});

describe("sortStoresByUrgency", () => {
  it("puts a failing refresh first, then access problems, healthy, and disconnected last", () => {
    const sorted = sortStoresByUrgency([
      store("off", { status: "disconnected" }),
      store("ok"),
      store("expired", { status: "expired" }),
      store("attention", { lastError: "Falha temporária" }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["attention", "expired", "ok", "off"]);
  });

  it("keeps the given order between stores in the same state and never mutates the input", () => {
    const input = [store("first"), store("second")];
    const sorted = sortStoresByUrgency(input);
    expect(sorted.map((item) => item.id)).toEqual(["first", "second"]);
    expect(sorted).not.toBe(input);
  });
});

describe("storesTotals", () => {
  it("adds the figures and counts problems without counting disconnected stores", () => {
    const totals = storesTotals([
      withActivity("a", { liveListings: 3, orders: 2, revenueCents: 10_000 }),
      store("b", { status: "expired" }),
      store("c", { status: "disconnected" }),
      store("d", { lastError: "Falha temporária" }),
    ]);
    expect(totals).toEqual({
      connected: 2,
      total: 4,
      needAttention: 2,
      liveListings: 3,
      orders: 2,
      revenueCents: 10_000,
    });
  });
});
