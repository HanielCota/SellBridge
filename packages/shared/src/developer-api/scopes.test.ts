import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVELOPER_SCOPES,
  DEVELOPER_SCOPE_LABELS,
  developerScopesSchema,
  knownDeveloperScopes,
  PARTNER_SCOPES,
} from "./scopes.ts";

describe("developerScopesSchema", () => {
  it("accepts orders with the buyer's personal data", () => {
    const parsed = developerScopesSchema.safeParse(["orders:read", "buyers:personal"]);

    expect(parsed.success).toBe(true);
  });

  it("refuses the buyer's personal data without orders", () => {
    const parsed = developerScopesSchema.safeParse(["buyers:personal"]);

    expect(parsed.success).toBe(false);
  });

  it("refuses an empty list", () => {
    const parsed = developerScopesSchema.safeParse([]);

    expect(parsed.success).toBe(false);
  });

  it("refuses a scope that does not exist", () => {
    const parsed = developerScopesSchema.safeParse(["orders:write"]);

    expect(parsed.success).toBe(false);
  });

  it("removes repeated scopes", () => {
    const parsed = developerScopesSchema.parse(["stores:read", "stores:read"]);

    expect(parsed).toEqual(["stores:read"]);
  });
});

describe("knownDeveloperScopes", () => {
  it("keeps only scopes that still exist", () => {
    const scopes = knownDeveloperScopes(["stores:read", "old:scope"]);

    expect(scopes).toEqual(["stores:read"]);
  });
});

describe("DEVELOPER_SCOPE_LABELS", () => {
  it("warns on the support option that messages may carry personal data", () => {
    expect(DEVELOPER_SCOPE_LABELS["support:read"]).toContain("dados pessoais");
  });
});

describe("DEFAULT_DEVELOPER_SCOPES", () => {
  it("leaves entry links and the buyer's address unticked", () => {
    expect(DEFAULT_DEVELOPER_SCOPES).not.toContain("links:create");
    expect(DEFAULT_DEVELOPER_SCOPES).not.toContain("buyers:personal");
    expect(DEFAULT_DEVELOPER_SCOPES).toContain("orders:read");
  });

  it("leaves every partner scope unticked", () => {
    const ticked = DEFAULT_DEVELOPER_SCOPES.filter((scope) => PARTNER_SCOPES.includes(scope));

    expect(ticked).toEqual([]);
  });
});
