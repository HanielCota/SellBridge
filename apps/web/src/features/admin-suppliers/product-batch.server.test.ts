import type {
  getSupplierApprovalState,
  isSupplierActive,
  reserveShortItems,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  remove:
    vi.fn<
      (
        database: unknown,
        ref: { supplierId: string; productId: string },
      ) => Promise<{ outcome: "deleted" | "hidden"; pausedTargets: number }>
    >(),
  submit:
    vi.fn<(database: unknown, ref: { supplierId: string; productId: string }) => Promise<void>>(),
  active: vi.fn<typeof isSupplierActive>(),
  approval: vi.fn<typeof getSupplierApprovalState>(),
  reserveShort: vi.fn<typeof reserveShortItems>(),
  sync: vi.fn<(event: string) => Promise<boolean>>(),
  error: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  submitSupplierPanelProduct: mocks.submit,
  removeSupplierProduct: mocks.remove,
  isSupplierActive: mocks.active,
  getSupplierApprovalState: mocks.approval,
  reserveShortItems: mocks.reserveShort,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/stock-sync", () => ({ requestStockSync: mocks.sync }));
vi.mock("@sellbridge/shared/logger", () => ({ logger: { error: mocks.error } }));
import {
  publishSupplierDrafts,
  removeSupplierProducts,
  SUPPLIER_CLOSED_TO_PUBLISHING,
} from "./product-batch.server";

const supplierId = "b90fe97c-fd21-4ce8-ab70-908f233c7038";
const ready = "0b6c7f55-6f0e-4a59-9a8e-0f4a2a8b4c11";
const missingPhoto = "1c7d8066-7a1f-4b6a-8b9f-1a5b3b9c5d22";

function approvalState(status: "approved" | "pending" | "refused") {
  return {
    status,
    stage: null,
    missing: [],
    teamReason: null,
    refusalReason: null,
    registrationStatus: null,
    receitaLegalName: null,
    decidedBy: null,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue(true);
  mocks.approval.mockResolvedValue(approvalState("approved"));
  mocks.reserveShort.mockResolvedValue(0);
  mocks.sync.mockResolvedValue(true);
});

describe("publishSupplierDrafts", () => {
  it("publishes the ready drafts and keeps the refused ones with their reason", async () => {
    mocks.submit.mockImplementation(async (_database, ref) => {
      if (ref.productId === missingPhoto) {
        throw validationError("Corrija 1 pendência que impede publicar");
      }
    });

    const outcome = await publishSupplierDrafts({
      supplierId,
      productIds: [ready, missingPhoto],
    });

    expect(outcome).toEqual({
      done: [ready],
      refused: [{ productId: missingPhoto, reason: "Corrija 1 pendência que impede publicar" }],
      synchronizationQueued: true,
    });
    expect(mocks.submit).toHaveBeenCalledWith({}, { supplierId, productId: ready });
    expect(mocks.reserveShort).toHaveBeenCalledWith({}, [ready]);
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it("refuses the whole batch when the supplier is switched off", async () => {
    mocks.active.mockResolvedValue(false);

    await expect(publishSupplierDrafts({ supplierId, productIds: [ready] })).rejects.toThrow(
      SUPPLIER_CLOSED_TO_PUBLISHING,
    );

    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("refuses the whole batch when the supplier's sign-up was refused", async () => {
    mocks.approval.mockResolvedValue(approvalState("refused"));

    await expect(publishSupplierDrafts({ supplierId, productIds: [ready] })).rejects.toThrow(
      SUPPLIER_CLOSED_TO_PUBLISHING,
    );
  });

  it("logs an unexpected failure and answers it with a plain retry message", async () => {
    mocks.submit.mockRejectedValue(new Error("connection reset"));

    const outcome = await publishSupplierDrafts({ supplierId, productIds: [ready] });

    expect(outcome.done).toEqual([]);
    expect(outcome.refused[0]?.reason).toBe(
      "Não deu para salvar este produto agora. Tente de novo.",
    );
    expect(mocks.error).toHaveBeenCalledWith("admin_catalog.batch_item_failed", {
      productId: ready,
      error: expect.any(Error),
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});

describe("removeSupplierProducts", () => {
  const sold = "2d8e9177-8b2a-4c7b-9caf-2b6c4cad6e33";

  it("tells apart what was deleted for good from what was hidden, and syncs the paused listings", async () => {
    mocks.remove.mockImplementation(async (_database, ref) =>
      ref.productId === sold
        ? { outcome: "hidden", pausedTargets: 3 }
        : { outcome: "deleted", pausedTargets: 0 },
    );

    const outcome = await removeSupplierProducts({ supplierId, productIds: [ready, sold] });

    expect(outcome).toEqual({
      done: [ready, sold],
      refused: [],
      deleted: [ready],
      hidden: [sold],
      pausedTargets: 3,
      synchronizationQueued: true,
    });
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it("removes even for a switched-off supplier, and skips the sync when nothing was paused", async () => {
    mocks.active.mockResolvedValue(false);
    mocks.remove.mockResolvedValue({ outcome: "deleted", pausedTargets: 0 });

    const outcome = await removeSupplierProducts({ supplierId, productIds: [ready] });

    expect(outcome.deleted).toEqual([ready]);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("keeps a product already deleted meanwhile among the refused, with its reason", async () => {
    mocks.remove.mockRejectedValue(
      validationError("Este produto já foi excluído. Atualize a lista de produtos."),
    );

    const outcome = await removeSupplierProducts({ supplierId, productIds: [ready] });

    expect(outcome.refused).toEqual([
      { productId: ready, reason: "Este produto já foi excluído. Atualize a lista de produtos." },
    ]);
  });
});
