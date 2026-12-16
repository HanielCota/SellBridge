import { describe, expect, it } from "vitest";
import { listLogsInputSchema, presentLogLine, presentLogLines, redactLogLine } from "./mcp-logs";

describe("redactLogLine", () => {
  it("masks e-mails, tokens, documents and addresses inside a JSON line", () => {
    const line = JSON.stringify({
      event: "order.sync_failed",
      orderId: "123",
      buyerEmail: "ana@example.com",
      accessToken: "secret-token",
      shippingAddress: { street: "Rua A, 10" },
      note: "CPF 123.456.789-09 pediu ajuda",
    });

    const text = JSON.stringify(redactLogLine(line));

    expect(text).toContain('"orderId":"123"');
    expect(text).not.toContain("ana@example.com");
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("Rua A");
    expect(text).not.toContain("123.456.789-09");
  });

  it("scrubs a line that is not JSON as plain text", () => {
    const redacted = redactLogLine(
      "falhou para ana@example.com em https://x.test/?access_token=abc",
    );

    expect(typeof redacted).toBe("string");
    expect(JSON.stringify(redacted)).not.toContain("ana@example.com");
    expect(JSON.stringify(redacted)).not.toContain("access_token=abc");
  });

  it("scrubs a JSON line that is not an object", () => {
    expect(redactLogLine('"ana@example.com"')).not.toContain("ana@example.com");
  });
});

describe("presentLogLine", () => {
  it("keeps the line's columns and sends the time as ISO", () => {
    const presented = presentLogLine({
      id: 7,
      loggedAt: new Date("2026-12-15T12:00:00Z"),
      service: "worker",
      level: "error",
      event: "order.sync_failed",
      traceId: "0123456789abcdef",
      version: "test",
      line: JSON.stringify({ orderId: "123" }),
    });

    expect(presented).toEqual({
      loggedAt: "2026-12-15T12:00:00.000Z",
      service: "worker",
      level: "error",
      event: "order.sync_failed",
      traceId: "0123456789abcdef",
      entry: { orderId: "123" },
    });
  });
});

describe("list_logs text search", () => {
  it("matches visible log text after redaction", () => {
    const rows = [
      {
        id: 7,
        loggedAt: new Date("2026-12-15T12:00:00Z"),
        service: "worker",
        level: "error",
        event: "order.sync_failed",
        traceId: null,
        version: "test",
        line: JSON.stringify({ message: "Timeout while syncing", shippingAddress: "Rua Exemplo" }),
      },
    ] as const;

    expect(presentLogLines(rows, "timeout")).toHaveLength(1);
    expect(presentLogLines(rows, "Rua Exemplo")).toEqual([]);
  });
  it("refuses a search for an e-mail, a CPF, a phone or a CEP", () => {
    const byEmail = listLogsInputSchema.safeParse({ text: "ana@example.com" });
    const byDocument = listLogsInputSchema.safeParse({ text: "123.456.789-09" });
    const byPhone = listLogsInputSchema.safeParse({ text: "(11) 98765-4321" });
    const byPostalCode = listLogsInputSchema.safeParse({ text: "01310-100" });

    expect(byEmail.success).toBe(false);
    expect(byDocument.success).toBe(false);
    expect(byPhone.success).toBe(false);
    expect(byPostalCode.success).toBe(false);
  });

  it("accepts a search for an ordinary word", () => {
    const result = listLogsInputSchema.safeParse({ text: "timeout" });

    expect(result.success).toBe(true);
  });
});

describe("list_logs window", () => {
  it("refuses an end without a start", () => {
    const result = listLogsInputSchema.safeParse({ until: "2026-12-15T12:00:00Z" });

    expect(result.success).toBe(false);
  });

  it("refuses an end before the start", () => {
    const result = listLogsInputSchema.safeParse({
      from: "2026-12-15T12:00:00Z",
      until: "2026-12-15T11:00:00Z",
    });

    expect(result.success).toBe(false);
  });

  it("accepts a start with its end", () => {
    const result = listLogsInputSchema.safeParse({
      from: "2026-12-15T11:00:00Z",
      until: "2026-12-15T12:00:00Z",
    });

    expect(result.success).toBe(true);
  });
});
