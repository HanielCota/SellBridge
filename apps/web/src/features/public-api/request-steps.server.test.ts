import { describe, expect, it, vi } from "vitest";

vi.mock("./authenticate.server", () => ({
  authenticateApiKey: vi.fn<() => void>(),
  requireScope: vi.fn<() => void>(),
}));
vi.mock("./rate-limit.server", () => ({ enforceRateLimit: vi.fn<() => void>() }));

const { MAX_BODY_BYTES, readBody } = await import("./request-steps.server");

function requestOf(bytes: number) {
  return new Request("https://sellbridge.test/api/dev/v1/store-setups", {
    method: "POST",
    body: "a".repeat(bytes),
  });
}

describe("readBody", () => {
  it("refuses a body above the default 64 KB", async () => {
    const result = await readBody(requestOf(MAX_BODY_BYTES + 1));

    expect(result.ok).toBe(false);
  });

  it("accepts a larger body when the endpoint allows it", async () => {
    const result = await readBody(requestOf(100 * 1024), 256 * 1024);

    expect(result.ok).toBe(true);
  });

  it("names the endpoint limit when the body is still too large", async () => {
    const result = await readBody(requestOf(257 * 1024), 256 * 1024);

    expect(result).toMatchObject({ ok: false, problem: { status: 413 } });
    expect(JSON.stringify(result)).toContain("256 KB");
  });
});
