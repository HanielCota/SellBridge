import { describe, expect, it } from "vitest";
import {
  latestCoverFailure,
  nextPublishCoverStep,
  PUBLISH_COVER_RETRY_AFTER_IN_MS,
} from "./listing-ai.ts";

const NOW = new Date("2026-12-07T15:00:00Z");

function failedAgo(reason: string | null, agoInMs: number) {
  return { reason, failedAt: new Date(NOW.getTime() - agoInMs) };
}

const LONG_AGO_IN_MS = PUBLISH_COVER_RETRY_AFTER_IN_MS + 1;

describe("nextPublishCoverStep", () => {
  it("tries at once when the cover never failed", () => {
    expect(nextPublishCoverStep([], NOW)).toBe("try_now");
  });

  it("tries again once the last failure is old enough", () => {
    const failures = [failedAgo("generation_failed", LONG_AGO_IN_MS)];

    expect(nextPublishCoverStep(failures, NOW)).toBe("try_now");
  });

  it("waits while the last failure is recent", () => {
    const failures = [failedAgo("rate_limited", 60_000)];

    expect(nextPublishCoverStep(failures, NOW)).toBe("wait");
  });

  it("gives up after three failures of the photo itself", () => {
    const failures = [
      failedAgo("generation_failed", 3 * LONG_AGO_IN_MS),
      failedAgo("source_unavailable", 2 * LONG_AGO_IN_MS),
      failedAgo(null, LONG_AGO_IN_MS),
    ];

    expect(nextPublishCoverStep(failures, NOW)).toBe("give_up");
  });

  it("keeps waiting out a lack of credit, a missing key and a rate limit however long", () => {
    const failures = [
      failedAgo("out_of_credit", 5 * LONG_AGO_IN_MS),
      failedAgo("out_of_credit", 4 * LONG_AGO_IN_MS),
      failedAgo("not_configured", 3 * LONG_AGO_IN_MS),
      failedAgo("rate_limited", 2 * LONG_AGO_IN_MS),
      failedAgo("generation_failed", LONG_AGO_IN_MS),
    ];

    expect(nextPublishCoverStep(failures, NOW)).toBe("try_now");
  });
});

describe("latestCoverFailure", () => {
  it("names the newest failure", () => {
    const failures = [failedAgo("out_of_credit", 1000), failedAgo("rate_limited", 5000)];

    expect(latestCoverFailure(failures)).toBe("out_of_credit");
  });

  it("names nothing when there is no failure", () => {
    expect(latestCoverFailure([])).toBeNull();
  });
});
