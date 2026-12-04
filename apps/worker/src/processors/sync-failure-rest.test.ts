import { marketplaceError } from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import { syncFailureRest } from "./stock-price-sync.ts";

const RUN_START = new Date("2026-12-04T12:00:00Z");
const MINUTE_MILLISECONDS = 60 * 1000;
const permanent = marketplaceError("Resposta inesperada da Shopee", { retryable: false });
const passing = marketplaceError("A Shopee demorou para responder.", { retryable: true });

function restMinutes(previousPermanentFailures: number): number | null {
  const rest = syncFailureRest(previousPermanentFailures, permanent, RUN_START);
  if (rest.retryAfter === null) {
    return null;
  }
  return (rest.retryAfter.getTime() - RUN_START.getTime()) / MINUTE_MILLISECONDS;
}

describe("syncFailureRest", () => {
  it("tries a first permanent failure again next run", () => {
    expect(syncFailureRest(0, permanent, RUN_START)).toEqual({
      permanentFailures: 1,
      retryAfter: null,
    });
  });

  it("doubles the rest from the second permanent failure in a row", () => {
    expect([1, 2, 3, 4].map(restMinutes)).toEqual([30, 60, 120, 240]);
  });

  it("never rests longer than 6 hours", () => {
    expect(restMinutes(5)).toBe(360);
    expect(restMinutes(40)).toBe(360);
  });

  it("keeps trying a passing failure every run without counting it", () => {
    expect(syncFailureRest(3, passing, RUN_START)).toEqual({
      permanentFailures: 3,
      retryAfter: null,
    });
  });

  it("counts an error the marketplace did not classify as permanent", () => {
    expect(syncFailureRest(1, new Error("boom"), RUN_START).permanentFailures).toBe(2);
  });
});
