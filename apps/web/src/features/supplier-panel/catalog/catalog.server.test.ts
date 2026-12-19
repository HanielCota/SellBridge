import type {
  approveSupplierPanelProduct,
  deleteUnsoldSupplierPanelProduct,
  reserveShortItems,
  saveSupplierPanelDraft,
  setAdminSupplierProductActive,
  submitSupplierPanelProduct,
} from "@sellbridge/database/repositories";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  costRiseLoss: vi.fn<
    (productId: string, costCents: number) => Promise<{ listings: number; resellers: number }>
  >(async () => ({ listings: 0, resellers: 0 })),
  pauseLosing: vi.fn<(productIds: readonly string[]) => Promise<number>>(async () => 0),
  costs: vi.fn<() => Promise<Map<string, number>>>(async () => new Map()),
  save: vi.fn<typeof saveSupplierPanelDraft>(),
  approve: vi.fn<typeof approveSupplierPanelProduct>(),
  reserveShort: vi.fn<typeof reserveShortItems>(),
  setActive: vi.fn<typeof setAdminSupplierProductActive>(),
  remove: vi.fn<typeof deleteUnsoldSupplierPanelProduct>(),
  submit: vi.fn<typeof submitSupplierPanelProduct>(),
  enqueue: vi.fn<() => Promise<void>>(),
  log: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierProductCosts: mocks.costs,
  productsWithRaisedCost: (
    before: ReadonlyMap<string, number>,
    after: { id: string; costCents: number }[],
  ) =>
    after.flatMap((product) => {
      const previous = before.get(product.id);
      return previous !== undefined && product.costCents > previous ? [product.id] : [];
    }),
  saveSupplierPanelDraft: mocks.save,
  approveSupplierPanelProduct: mocks.approve,
  reserveShortItems: mocks.reserveShort,
  setAdminSupplierProductActive: mocks.setActive,
  deleteUnsoldSupplierPanelProduct: mocks.remove,
  submitSupplierPanelProduct: mocks.submit,
}));
vi.mock("@/features/listings/listing-loss-pause.server", () => ({
  costRiseLoss: mocks.costRiseLoss,
  pauseListingsLosingMoneyAfterCostChange: mocks.pauseLosing,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: { PRODUCT_GRID_ENABLED: false } }));
vi.mock("@/lib/server/queues", () => ({ enqueueStockPriceSync: mocks.enqueue }));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { info: mocks.log, warn: mocks.log, error: mocks.log },
}));
import {
  writePanelActive,
  writePanelApproval,
  writePanelDeletion,
  writePanelDraft,
  writePanelSubmission,
} from "./catalog.server";

const supplierId = "b90fe97c-fd21-4ce8-ab70-908f233c7038";
const productId = "e937a566-b7bc-4305-b3c0-448e7133fcfe";
const input = {
  supplierId,
  productId,
  values: {
    sku: "A",
    title: "",
    description: "",
    costCents: 0,
    suggestedPriceCents: 0,
    stock: 0,
    categoryId: null,
    imageUrls: [],
  },
};
type Stored = Awaited<ReturnType<typeof saveSupplierPanelDraft>>;
function stored(reviewStatus: Stored["reviewStatus"]): Stored {
  const now = new Date("2026-10-16T12:00:00Z");
  return {
    ...input.values,
    id: productId,
    supplierId,
    mercadoLivreAttributes: {},
    mercadoLivreCategoryId: null,
    mercadoLivreCategoryName: null,
    warrantyType: null,
    warrantyDays: null,
    videoUrl: null,
    madeToOrderDays: null,
    carrierOnly: false,
    modelId: null,
    color: null,
    size: null,
    variantAttributes: {},
    variantFiscal: {},
    reservedStock: 0,
    erpProductId: null,
    erpStockReadAt: null,
    active: true,
    reviewStatus,
    rejectionReasons: [],
    submittedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    removedAt: null,
    createdAt: now,
    updatedAt: now,
    categoryName: null,
    categorySlug: null,
    fiscal: {},
    fiscalRequired: false,
    weightRequired: false,
    completeness: { score: 0, blocking: [], improvements: [], fiscal: [], canSubmit: true },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enqueue.mockResolvedValue();
  mocks.reserveShort.mockResolvedValue(0);
  mocks.costs.mockResolvedValue(new Map());
  mocks.costRiseLoss.mockResolvedValue({ listings: 0, resellers: 0 });
});

describe("writePanelDraft", () => {
  it("answers a version conflict as a result the form can show", async () => {
    mocks.save.mockRejectedValue(conflictError("Este produto foi alterado em outra janela"));
    await expect(writePanelDraft(input)).resolves.toEqual({
      saved: false,
      conflict: "Este produto foi alterado em outra janela",
    });
  });

  it("hides a database failure behind a clear message and logs it", async () => {
    mocks.save.mockRejectedValue(new Error("connection reset"));
    await expect(writePanelDraft(input)).rejects.toMatchObject({
      message: "Não foi possível salvar o produto, tente de novo.",
    });
    expect(mocks.log).toHaveBeenCalledWith("supplier_panel.draft_save_failed", {
      error: expect.any(Error),
    });
  });

  it("syncs resellers' listings only when an approved product changed", async () => {
    mocks.save.mockResolvedValue(stored("draft"));
    await writePanelDraft(input);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    mocks.save.mockResolvedValue(stored("approved"));
    await expect(writePanelDraft(input)).resolves.toMatchObject({ saved: true });
    expect(mocks.reserveShort).toHaveBeenCalledWith({}, [productId]);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe("writePanelDraft with a raised cost", () => {
  const raised = { ...input, values: { ...input.values, costCents: 20_000 } };

  beforeEach(() => {
    mocks.costs.mockResolvedValue(new Map([[productId, 9_500]]));
    mocks.costRiseLoss.mockResolvedValue({ listings: 3, resellers: 2 });
    mocks.save.mockResolvedValue({ ...stored("approved"), costCents: 20_000 });
  });

  it("holds a cost that puts live listings at a loss until the supplier confirms it", async () => {
    const result = await writePanelDraft(raised);

    expect(result).toEqual({
      saved: false,
      costRise: { costCents: 20_000, previousCostCents: 9_500, listings: 3, resellers: 2 },
    });
    expect(mocks.costRiseLoss).toHaveBeenCalledWith(productId, 20_000);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("saves the confirmed cost and pauses the listings it put at a loss before the sync", async () => {
    const result = await writePanelDraft({ ...raised, confirmedCostCents: 20_000 });

    expect(result).toMatchObject({ saved: true });
    expect(mocks.pauseLosing).toHaveBeenCalledWith([productId]);
    expect(mocks.pauseLosing.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.enqueue.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("asks again when the supplier typed another cost after confirming one", async () => {
    const result = await writePanelDraft({ ...raised, confirmedCostCents: 15_000 });

    expect(result).toMatchObject({ saved: false, costRise: { costCents: 20_000 } });
  });

  it("saves at once a raise that leaves every listing paying", async () => {
    mocks.costRiseLoss.mockResolvedValue({ listings: 0, resellers: 0 });

    const result = await writePanelDraft(raised);

    expect(result).toMatchObject({ saved: true });
  });

  it("never asks about a lower cost", async () => {
    mocks.save.mockResolvedValue({ ...stored("approved"), costCents: 5_000 });

    const result = await writePanelDraft({
      ...input,
      values: { ...input.values, costCents: 5_000 },
    });

    expect(result).toMatchObject({ saved: true });
    expect(mocks.costRiseLoss).not.toHaveBeenCalled();
    expect(mocks.pauseLosing).toHaveBeenCalledWith([]);
  });
});

describe("writePanelApproval", () => {
  it("keeps the approval when the shortage reservation fails", async () => {
    mocks.approve.mockResolvedValue(stored("approved"));
    mocks.reserveShort.mockRejectedValue(new Error("lock timeout"));
    await expect(writePanelApproval({ supplierId, productId }, "admin")).resolves.toMatchObject({
      reviewStatus: "approved",
    });
    expect(mocks.approve).toHaveBeenCalledWith({}, { supplierId, productId, reviewerId: "admin" });
    expect(mocks.log).toHaveBeenCalledWith("supplier_panel.short_reservation_failed", {
      productIds: [productId],
      error: expect.any(Error),
    });
  });
});

describe("writePanelActive", () => {
  it("takes the supplier's own product off sale and asks the worker to sync", async () => {
    mocks.setActive.mockResolvedValue({
      product: { ...stored("approved"), active: false },
      pausedTargets: 2,
    });

    const result = await writePanelActive({ supplierId, productId, active: false });

    expect(mocks.setActive).toHaveBeenCalledWith({}, { supplierId, productId, active: false });
    expect(result).toEqual({ id: productId, active: false, pausedTargets: 2 });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.log).toHaveBeenCalledWith("supplier_panel.product_active_changed", {
      supplierId,
      productId,
      active: false,
      pausedTargets: 2,
    });
  });

  it("passes a product of another supplier through as not found", async () => {
    mocks.setActive.mockRejectedValue(notFoundError("Produto não encontrado neste fornecedor"));

    await expect(writePanelActive({ supplierId, productId, active: false })).rejects.toMatchObject({
      message: "Produto não encontrado neste fornecedor",
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe("writePanelDeletion", () => {
  it("deletes the supplier's own unsold product and traces it", async () => {
    mocks.remove.mockResolvedValue();

    const result = await writePanelDeletion({ supplierId, productId });

    expect(mocks.remove).toHaveBeenCalledWith({}, { supplierId, productId });
    expect(result).toEqual({ id: productId });
    expect(mocks.log).toHaveBeenCalledWith("supplier_panel.product_deleted", {
      supplierId,
      productId,
    });
  });

  it("passes the refusal of a published or sold product through unchanged", async () => {
    mocks.remove.mockRejectedValue(conflictError("Este produto já foi publicado"));

    await expect(writePanelDeletion({ supplierId, productId })).rejects.toMatchObject({
      message: "Este produto já foi publicado",
    });
    expect(mocks.log).not.toHaveBeenCalledWith("supplier_panel.product_deleted", expect.anything());
  });
});

describe("writePanelSubmission", () => {
  it("puts a published product on the resellers' listings right away", async () => {
    mocks.submit.mockResolvedValue(stored("approved"));

    const product = await writePanelSubmission({ supplierId, productId });

    expect(product.reviewStatus).toBe("approved");
    expect(mocks.reserveShort).toHaveBeenCalledWith({}, [productId]);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });
});
