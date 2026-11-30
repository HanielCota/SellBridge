import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, createTestTenantPair } from "../testing/fixtures.ts";
import { listReportGoals, replaceReportGoals } from "./report-goals.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
});

afterAll(async () => {
  await tenants.cleanup();
  await database.$client.end();
});

describe("report goals", () => {
  it("replaces every goal and drops the ones left out", async () => {
    await replaceReportGoals(database, tenants.tenantA, [
      { metric: "revenue", value: 2_000_000 },
      { metric: "cancelled", value: 500 },
    ]);

    await replaceReportGoals(database, tenants.tenantA, [{ metric: "cancelled", value: 300 }]);

    expect(await listReportGoals(database, tenants.tenantA)).toEqual([
      { metric: "cancelled", value: 300 },
    ]);
  });

  it("keeps each reseller's goals apart", async () => {
    await replaceReportGoals(database, tenants.tenantA, [{ metric: "orders", value: 100 }]);
    await replaceReportGoals(database, tenants.tenantB, [
      { metric: "orders", value: 7 },
      { metric: "margin", value: 2000 },
    ]);

    await replaceReportGoals(database, tenants.tenantB, []);

    expect(await listReportGoals(database, tenants.tenantA)).toEqual([
      { metric: "orders", value: 100 },
    ]);
    expect(await listReportGoals(database, tenants.tenantB)).toEqual([]);
  });
});
