import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getHome: vi.fn<(input: { data: { supplierId: string; refresh?: boolean } }) => Promise<object>>(
    async () => ({}),
  ),
}));
vi.mock("./home.functions", () => ({ getSupplierHomeFn: mocks.getHome }));

const { supplierHomeQueryOptions } = await import("./home.queries");

const SUPPLIER = "8b0f6f7e-1c1f-4d9a-9a39-5c1f6f0b2a11";

describe("supplier home query", () => {
  it("marks the open page's refresh apart from the first load of a visit", async () => {
    const client = new QueryClient();
    const options = supplierHomeQueryOptions(SUPPLIER);

    await client.fetchQuery(options);
    await client.refetchQueries({ queryKey: options.queryKey });

    expect(mocks.getHome.mock.calls.map(([input]) => input.data.refresh)).toEqual([false, true]);
  });
});
