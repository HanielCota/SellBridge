import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  info: vi.fn<(event: string, fields: unknown) => void>(),
  debug: vi.fn<(event: string, fields: unknown) => void>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { info: mocks.info, debug: mocks.debug, warn: vi.fn<() => void>() },
}));

const { logSupplierHomeLoaded } = await import("./home.server");

const SUMMARY = {
  supplierId: "8b0f6f7e-1c1f-4d9a-9a39-5c1f6f0b2a11",
  acceptTotal: 2,
  progressTotal: 1,
  catalogFixes: 0,
  stoppedInvoices: 0,
  draftProducts: 3,
};

beforeEach(() => {
  mocks.info.mockReset();
  mocks.debug.mockReset();
});

describe("supplier home log", () => {
  it("records a new visit at info", () => {
    logSupplierHomeLoaded(SUMMARY, false);

    expect(mocks.info).toHaveBeenCalledWith("supplier_panel.home_loaded", SUMMARY);
    expect(mocks.debug).not.toHaveBeenCalled();
  });

  it("keeps the minute refresh of an open page out of the info logs", () => {
    logSupplierHomeLoaded(SUMMARY, true);

    expect(mocks.info).not.toHaveBeenCalled();
    expect(mocks.debug).toHaveBeenCalledWith("supplier_panel.home_refreshed", SUMMARY);
  });
});
