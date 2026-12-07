import { describe, expect, it } from "vitest";
import { RESEND_WAIT_IN_MS, resendButtonLabel, secondsUntil } from "./resend-wait";

describe("secondsUntil", () => {
  it("counts a whole minute right after a link went out", () => {
    expect(secondsUntil(RESEND_WAIT_IN_MS, 0)).toBe(60);
  });

  it("rounds a part of a second up", () => {
    expect(secondsUntil(10_000, 9_001)).toBe(1);
  });

  it("stops at zero once the wait is over", () => {
    expect(secondsUntil(10_000, 12_000)).toBe(0);
  });

  it("reads a broken clock as no wait", () => {
    expect(secondsUntil(Number.NaN, 0)).toBe(0);
  });
});

describe("resendButtonLabel", () => {
  it("shows the seconds left while the button waits", () => {
    const label = resendButtonLabel({ isSending: false, secondsLeft: 45, idleLabel: "Reenviar" });

    expect(label).toBe("Reenviar em 45 s");
  });

  it("shows the sending state first", () => {
    const label = resendButtonLabel({ isSending: true, secondsLeft: 45, idleLabel: "Reenviar" });

    expect(label).toBe("Enviando…");
  });

  it("shows its own words once it can send", () => {
    const label = resendButtonLabel({ isSending: false, secondsLeft: 0, idleLabel: "Reenviar" });

    expect(label).toBe("Reenviar");
  });
});
