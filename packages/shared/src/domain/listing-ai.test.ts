import { describe, expect, it } from "vitest";
import {
  COVER_CHOICE_NEEDED_REASON,
  isCoverChoiceNeeded,
  latestCoverFailure,
  nextAutomaticCoverStep,
  nextPublishCoverStep,
  PUBLISH_COVER_RETRY_AFTER_IN_MS,
  PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS,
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

function withoutCredit(count: number) {
  return Array.from({ length: count }, (_, index) =>
    failedAgo(
      index % 2 === 0 ? "out_of_credit" : "not_configured",
      (index + 1) * PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS,
    ),
  );
}

describe("nextAutomaticCoverStep", () => {
  it("tries a third time after two failures without credit", () => {
    expect(nextAutomaticCoverStep(withoutCredit(2), NOW)).toBe("try_now");
  });

  it("stops at the third failure without credit", () => {
    expect(nextAutomaticCoverStep(withoutCredit(3), NOW)).toBe("give_up");
  });

  it.each(["out_of_credit", "not_configured"])("waits a whole hour after %s", (reason) => {
    const oneHourInMs = 60 * 60 * 1000;

    expect(nextAutomaticCoverStep([failedAgo(reason, oneHourInMs - 1)], NOW)).toBe("wait");
    expect(nextAutomaticCoverStep([failedAgo(reason, oneHourInMs)], NOW)).toBe("try_now");
  });

  it.each(["rate_limited", "generation_failed"])("tries again 30 minutes after %s", (reason) => {
    const halfAnHourInMs = 30 * 60 * 1000;

    expect(nextAutomaticCoverStep([failedAgo(reason, halfAnHourInMs - 1)], NOW)).toBe("wait");
    expect(nextAutomaticCoverStep([failedAgo(reason, halfAnHourInMs)], NOW)).toBe("try_now");
  });

  it("stops after three paid tries, even when a rate limit or the credit ended each one", () => {
    const failures = ["rate_limited", "out_of_credit", "rate_limited"].map((reason, index) => ({
      ...failedAgo(reason, (index + 1) * PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS),
      wasPaid: true,
    }));

    expect(nextAutomaticCoverStep(failures.slice(1), NOW)).toBe("try_now");
    expect(nextAutomaticCoverStep(failures, NOW)).toBe("give_up");
  });

  it("keeps waiting out a rate limit however many times it happened", () => {
    const failures = Array.from({ length: 10 }, (_, index) =>
      failedAgo("rate_limited", (index + 1) * LONG_AGO_IN_MS),
    );

    expect(nextAutomaticCoverStep(failures, NOW)).toBe("try_now");
  });

  it("still gives up after three failures of the photo itself", () => {
    const failures = [
      failedAgo("generation_failed", 3 * LONG_AGO_IN_MS),
      failedAgo("generation_failed", 2 * LONG_AGO_IN_MS),
      failedAgo("generation_failed", LONG_AGO_IN_MS),
    ];

    expect(nextAutomaticCoverStep(failures, NOW)).toBe("give_up");
  });
});

describe("isCoverChoiceNeeded", () => {
  it("tells the stopped cover apart from any other refusal", () => {
    expect(isCoverChoiceNeeded(COVER_CHOICE_NEEDED_REASON)).toBe(true);
    expect(isCoverChoiceNeeded("A Shopee recusou o título.")).toBe(false);
    expect(isCoverChoiceNeeded(null)).toBe(false);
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
