import { describe, expect, it } from "vitest";
import { megabytesLabel, serverLogDetails, serverLogSummary } from "./server-log-line";

describe("serverLogSummary", () => {
  it("prefers the reason given to people over the error's message", () => {
    const line = JSON.stringify({
      event: "store.order_check_without_access",
      reason: "A loja está sem acesso.",
      error: { message: "401 Unauthorized" },
    });

    expect(serverLogSummary(line)).toBe("A loja está sem acesso.");
  });

  it("reads the error's message when there is no reason", () => {
    const line = JSON.stringify({ error: { name: "AppError", message: "Bling sem permissão" } });

    expect(serverLogSummary(line)).toBe("Bling sem permissão");
  });

  it("has no summary for an entry without a message or for a cut line", () => {
    expect(serverLogSummary(JSON.stringify({ event: "order.saved", orderId: "1" }))).toBeNull();
    expect(serverLogSummary('{"event":"order.saved","reason":"cort')).toBeNull();
  });

  it("shortens a long message", () => {
    const summary = serverLogSummary(JSON.stringify({ reason: "a".repeat(500) }));

    expect(summary).toHaveLength(160);
    expect(summary?.endsWith("…")).toBe(true);
  });
});

describe("serverLogDetails", () => {
  it("indents a whole entry and shows a cut one as it is", () => {
    expect(serverLogDetails('{"event":"order.saved"}')).toBe('{\n  "event": "order.saved"\n}');
    expect(serverLogDetails('{"event":"order.sa')).toBe('{"event":"order.sa');
  });
});

describe("megabytesLabel", () => {
  it("writes megabytes the Brazilian way", () => {
    expect(megabytesLabel(12 * 1024 * 1024)).toBe("12 MB");
    expect(megabytesLabel(0.4 * 1024 * 1024)).toBe("0,4 MB");
  });
});
