import type { removeSupplierTarget } from "@sellbridge/database/repositories";
import { conflictError } from "@sellbridge/shared/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  remove: vi.fn<typeof removeSupplierTarget>(),
  enqueue: vi.fn<() => Promise<void>>(),
  log: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({ removeSupplierTarget: mocks.remove }));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/features/listings/listing-loss-pause.server", () => ({
  costRiseLoss: vi.fn<() => Promise<null>>(),
  pauseListingsLosingMoneyAfterCostChange: vi.fn<() => Promise<number>>(),
}));
vi.mock("@/lib/server/environment", () => ({ environment: { PRODUCT_GRID_ENABLED: false } }));
vi.mock("@/lib/server/queues", () => ({ enqueueStockPriceSync: mocks.enqueue }));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { info: mocks.log, warn: mocks.log, error: mocks.log },
}));
import { writeRemoval } from "./removal.server";

const supplierId = "b90fe97c-fd21-4ce8-ab70-908f233c7038";
const modelId = "e937a566-b7bc-4305-b3c0-448e7133fcfe";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enqueue.mockResolvedValue();
});

describe("writeRemoval", () => {
  it("syncs the stock when deleting a grid paused live listings", async () => {
    mocks.remove.mockResolvedValue({ kept: true, pausedTargets: 2 });

    const result = await writeRemoval({ supplierId, modelId });

    expect(result).toEqual({ kept: true, pausedTargets: 2 });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.log).toHaveBeenCalledWith("supplier_panel.product_removed", {
      supplierId,
      modelId,
      kept: true,
      pausedTargets: 2,
    });
  });

  it("skips the stock sync when no listing was live", async () => {
    mocks.remove.mockResolvedValue({ kept: false, pausedTargets: 0 });

    await writeRemoval({ supplierId, modelId });

    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("passes a refusal through unchanged and traces nothing", async () => {
    mocks.remove.mockRejectedValue(conflictError("Este produto já foi excluído"));

    await expect(writeRemoval({ supplierId, modelId })).rejects.toMatchObject({
      message: "Este produto já foi excluído",
    });
    expect(mocks.log).not.toHaveBeenCalledWith("supplier_panel.product_removed", expect.anything());
  });
});
