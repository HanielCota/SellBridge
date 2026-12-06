import { describe, expect, it } from "vitest";
import { envelopeSchema } from "./schemas.ts";

describe("envelopeSchema", () => {
  it("reads null error and message as absent", () => {
    const envelope = envelopeSchema.parse({ request_id: "req-1", error: null, message: null });

    expect(envelope).toEqual({ request_id: "req-1", error: undefined, message: undefined });
  });

  it("reads an envelope that carries only the payload", () => {
    const parsed = envelopeSchema.safeParse({ response: { item_id: 1 } });

    expect(parsed.success).toBe(true);
  });

  it("cuts a message longer than the limit instead of refusing the answer", () => {
    const envelope = envelopeSchema.parse({ error: "error_param", message: "a".repeat(2001) });

    expect(envelope.message).toBe("a".repeat(2000));
  });

  it("cuts an error name and a request id longer than their limits", () => {
    const envelope = envelopeSchema.parse({
      request_id: "r".repeat(101),
      error: "e".repeat(201),
    });

    expect(envelope.request_id).toHaveLength(100);
    expect(envelope.error).toHaveLength(200);
  });

  it("still refuses an error that is not text", () => {
    const parsed = envelopeSchema.safeParse({ error: 500 });

    expect(parsed.success).toBe(false);
  });
});
