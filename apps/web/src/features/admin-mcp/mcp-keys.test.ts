import { describe, expect, it } from "vitest";
import { MCP_KEY_VALIDITY_DAYS, mcpKeyExpiration, mcpKeyStatus } from "./mcp-keys";

const NOW = new Date("2026-12-16T12:00:00Z");
const LATER = new Date("2027-01-16T12:00:00Z");

describe("mcpKeyStatus", () => {
  it("is active before it expires", () => {
    expect(mcpKeyStatus({ revokedAt: null, expiresAt: LATER }, NOW)).toBe("active");
  });

  it("is expired at the exact expiry moment", () => {
    expect(mcpKeyStatus({ revokedAt: null, expiresAt: NOW }, NOW)).toBe("expired");
  });

  it("stays revoked after it would also have expired", () => {
    const key = { revokedAt: NOW, expiresAt: NOW };

    expect(mcpKeyStatus(key, LATER)).toBe("revoked");
  });
});

describe("mcpKeyExpiration", () => {
  it("lasts the validity days from now", () => {
    const expiresAt = mcpKeyExpiration(NOW);

    expect(expiresAt.getTime() - NOW.getTime()).toBe(MCP_KEY_VALIDITY_DAYS * 86_400_000);
  });
});
