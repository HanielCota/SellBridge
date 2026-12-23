import { conflictError } from "@sellbridge/shared/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  candidates: vi.fn<() => Promise<unknown[]>>(),
  load: vi.fn<() => Promise<unknown>>(),
  openSent: vi.fn<(owner: unknown, shipmentIds: string[]) => Promise<unknown[]>>(),
  recordSent: vi.fn<(labels: unknown[]) => Promise<void>>(),
  warn: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  recordLabelsPrinted: vi.fn<() => Promise<void>>(),
  recordLabelsWaiting: vi.fn<() => Promise<void>>(),
  supplierLabelShipments: mocks.candidates,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/features/fulfillment/label-records.server", () => ({
  keepLabelRecord: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/features/fulfillment/marketplace.server", () => ({ loadMarketplaceLabels: mocks.load }));
vi.mock("@/features/fulfillment/reseller-label.server", () => ({
  openResellerLabels: mocks.openSent,
  recordResellerLabelsPrinted: mocks.recordSent,
}));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { warn: mocks.warn, info: vi.fn<() => void>(), error: vi.fn<() => void>() },
}));
import { marketplaceError, PICKUP_CONFIRMATION_CAUSE } from "@sellbridge/marketplaces";
import { senderToRegisterMessage } from "@/features/fulfillment/shopee-pickup";
import { printSupplierLabels } from "./batch-labels.server";

const supplierId = "8c1f2b6e-3c1a-4a59-9d2e-1b2c3d4e5f60";
const ids = {
  address: "11111111-1111-4111-8111-111111111111",
  pickup: "22222222-2222-4222-8222-222222222222",
  foreign: "33333333-3333-4333-8333-333333333333",
};
const address = {
  street: "Rua das Fábricas",
  number: "250",
  complement: "",
  neighborhood: "Centro",
  city: "Divinópolis",
  state: "MG",
  cep: "35500024",
};

function candidate(id: string) {
  return {
    id,
    orderId: `order-${id}`,
    tenantId: "tenant",
    status: "ready",
    orderStatus: "paid",
    storeId: "store",
    shopName: "Loja Centro",
    marketplace: "shopee",
    manualSale: false,
    resellerLabelFormat: null,
    preparationHold: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.candidates.mockResolvedValue([candidate(ids.address), candidate(ids.pickup)]);
  mocks.load.mockResolvedValue({
    files: [],
    printed: [],
    refused: [
      {
        orderId: `order-${ids.address}`,
        error: conflictError(senderToRegisterMessage("Loja Centro", address)),
      },
      {
        orderId: `order-${ids.pickup}`,
        error: marketplaceError("Confirme a coleta", {
          retryable: false,
          causes: [PICKUP_CONFIRMATION_CAUSE],
        }),
      },
    ],
  });
});

describe("printSupplierLabels", () => {
  it("logs a refused label with its account and order, without the address only the supplier sees", async () => {
    const report = await printSupplierLabels({
      supplierId,
      shipmentIds: [ids.address, ids.pickup, ids.foreign],
      format: "pdf",
      renewDocument: false,
    });

    const shown = report.results.find((result) => result.shipmentId === ids.address);
    expect(shown).toMatchObject({ reason: expect.stringContaining("Rua das Fábricas") });
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn).toHaveBeenCalledWith("supplier_panel.label_refused", {
      supplierId,
      tenantId: "tenant",
      orderId: `order-${ids.address}`,
      shipmentId: ids.address,
      problemKey: ids.address,
      reason: expect.stringMatching(/coleta e devolução\. Nenhuma etiqueta foi gerada\.$/),
    });
  });

  it("prints the files the resellers sent without asking the marketplace, one per order", async () => {
    const sent = { manualSale: true, resellerLabelFormat: "pdf" };
    mocks.candidates.mockResolvedValue([
      { ...candidate(ids.address), ...sent },
      { ...candidate(ids.pickup), ...sent },
    ]);
    const label = {
      shipmentId: ids.address,
      externalOrderId: "2412ABC",
      format: "pdf",
      bytes: Buffer.from("%PDF-1.7"),
    };
    // The second file was deleted between opening the list and printing.
    mocks.openSent.mockResolvedValue([label]);

    const report = await printSupplierLabels({
      supplierId,
      shipmentIds: [ids.address, ids.pickup],
      format: "pdf",
      renewDocument: false,
    });

    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.openSent).toHaveBeenCalledWith({ supplierId }, [ids.address, ids.pickup]);
    expect(mocks.recordSent).toHaveBeenCalledWith([label]);
    expect(report.files).toEqual([
      expect.objectContaining({
        sentForOrder: "2412ABC",
        contentBase64: Buffer.from("%PDF-1.7").toString("base64"),
      }),
    ]);
    expect(report).toMatchObject({ printedCount: 1, failedCount: 1 });
  });
});
