import { describe, expect, it } from "vitest";
import {
  clearRoundStart,
  nextRoundStart,
  publishRoundKey,
  readRoundStart,
  roundStorageWithFallback,
  type RoundStorage,
  writeRoundStart,
} from "./publish-round-storage";

function memoryStorage(): RoundStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

const START = "2026-12-08T12:00:00.000Z";

describe("round start storage", () => {
  it("keeps and dismisses a round when the browser blocks storage", () => {
    const storage = roundStorageWithFallback(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    expect(readRoundStart(storage, "user-a")).toBeNull();
    writeRoundStart(storage, "user-a", START);
    expect(readRoundStart(storage, "user-a")).toBe(START);
    expect(readRoundStart(storage, "user-b")).toBeNull();
    clearRoundStart(storage, "user-a");
    expect(readRoundStart(storage, "user-a")).toBeNull();
  });

  it("reads back the start it kept for the same user only", () => {
    const storage = memoryStorage();

    writeRoundStart(storage, "user-a", START);

    expect(readRoundStart(storage, "user-a")).toBe(START);
    expect(readRoundStart(storage, "user-b")).toBeNull();
  });

  it("forgets a value that is not a round start", () => {
    const storage = memoryStorage();
    storage.setItem(publishRoundKey("user-a"), "{not json");

    expect(readRoundStart(storage, "user-a")).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it("ignores a kept value with a date that does not parse", () => {
    const storage = memoryStorage();
    storage.setItem(publishRoundKey("user-a"), JSON.stringify({ startedAt: "08/12/2026" }));

    expect(readRoundStart(storage, "user-a")).toBeNull();
  });

  it("clears the start once dismissed", () => {
    const storage = memoryStorage();
    writeRoundStart(storage, "user-a", START);

    clearRoundStart(storage, "user-a");

    expect(readRoundStart(storage, "user-a")).toBeNull();
  });
});

describe("nextRoundStart", () => {
  it("takes the server's start while anything is going out", () => {
    const next = nextRoundStart(null, { inProgress: 3, total: 12, roundStartedAt: START });

    expect(next).toBe(START);
  });

  it("keeps the start after the round ends so the result survives a reload", () => {
    const next = nextRoundStart(START, { inProgress: 0, total: 12, roundStartedAt: START });

    expect(next).toBe(START);
  });

  it("drops the start when the round holds nothing", () => {
    const next = nextRoundStart(START, { inProgress: 0, total: 0, roundStartedAt: null });

    expect(next).toBeNull();
  });
});
