import { describe, expect, it } from "vitest";
import { recurringJobTemplate } from "./recurring-job.ts";

describe("recurringJobTemplate", () => {
  it("tries a failed run again before it counts as a final failure", () => {
    const { opts } = recurringJobTemplate("deliver-notifications");

    expect(opts.attempts).toBeGreaterThan(1);
    expect(opts.backoff).toMatchObject({ type: "exponential" });
  });

  it("names the job after its scheduler and keeps a short history", () => {
    const template = recurringJobTemplate("track-shipments");

    expect(template).toMatchObject({
      name: "track-shipments",
      data: {},
      opts: { removeOnComplete: 10, removeOnFail: 50 },
    });
  });
});
