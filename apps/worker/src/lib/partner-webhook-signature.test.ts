import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  nextPartnerAttemptAt,
  PARTNER_MAX_ATTEMPTS,
  signPartnerEvent,
} from "./partner-webhook-signature.ts";

describe("signPartnerEvent", () => {
  it("signs the event id, timestamp and raw body with the endpoint secret", () => {
    const input = {
      secret: "whsec_x",
      eventId: "e1",
      timestampInSeconds: 1_700_000_000,
      rawBody: "{}",
    };

    const signature = signPartnerEvent(input);

    const expected = createHmac("sha256", "whsec_x").update("e1.1700000000.{}").digest("hex");
    expect(signature).toBe(`v1=${expected}`);
  });

  it("changes when the body changes", () => {
    const base = { secret: "whsec_x", eventId: "e1", timestampInSeconds: 1 };

    const first = signPartnerEvent({ ...base, rawBody: "{}" });
    const second = signPartnerEvent({ ...base, rawBody: '{"a":1}' });

    expect(first).not.toBe(second);
  });
});

describe("nextPartnerAttemptAt", () => {
  const now = new Date("2026-12-10T07:00:00Z");

  it("waits one minute after the first failure", () => {
    expect(nextPartnerAttemptAt(1, now)?.toISOString()).toBe("2026-12-10T07:01:00.000Z");
  });

  it("waits six hours after the fifth failure", () => {
    expect(nextPartnerAttemptAt(5, now)?.toISOString()).toBe("2026-12-10T13:00:00.000Z");
  });

  it("gives up after six attempts", () => {
    expect(PARTNER_MAX_ATTEMPTS).toBe(6);
    expect(nextPartnerAttemptAt(6, now)).toBeNull();
  });
});
