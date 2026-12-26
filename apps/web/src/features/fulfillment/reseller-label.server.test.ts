import type { putParcelLabel, readParcelLabels } from "@sellbridge/database/repositories";
import { createFileCipher } from "@sellbridge/shared/file-cipher";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  encryptionKey: Buffer.alloc(32, 7).toString("base64"),
  put: vi.fn<typeof putParcelLabel>(),
  read: vi.fn<typeof readParcelLabels>(),
  printed: vi.fn<(...input: unknown[]) => Promise<void>>(),
  loadMarketplaceLabel: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  panelShipment: vi.fn<(...input: unknown[]) => Promise<string>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  putParcelLabel: mocks.put,
  readParcelLabels: mocks.read,
  recordLabelsPrinted: mocks.printed,
}));
vi.mock("@sellbridge/database/repositories/marketplace-access", () => ({
  authorizedParcelTenant: async () => "tenant",
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: { TOKEN_ENCRYPTION_KEY: mocks.encryptionKey },
}));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: () => "https://app.example.test" }));
vi.mock("@/lib/server/tenant-session", () => ({
  requireSellerRequest: async () => ({ tenantId: "tenant" }),
}));
vi.mock("@/lib/server/panel-label-access", () => ({
  assertSupplierLabelAvailable: vi.fn<() => void>(),
  panelLabelIds: (form: URLSearchParams | null) =>
    form?.has("supplierId") === true ? { supplierId: "supplier", shipmentId: "parcel" } : null,
  panelLabelShipmentId: mocks.panelShipment,
}));
vi.mock("@/features/fulfillment/marketplace.server", () => ({
  loadMarketplaceLabel: mocks.loadMarketplaceLabel,
  shopeePickupStep: async () => ({ kind: "proceed", pickup: undefined }),
}));

import { Route } from "@/routes/api/pedidos/$orderId/etiqueta";
import { changeResellerLabel, resellerLabelUpload } from "./reseller-label.server";

const ORDER_ID = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";
const SHIPMENT_ID = "5d0a5a86-1b86-4bb0-8a8e-0f4f3f3f8a11";
const PDF = Buffer.from("%PDF-1.7 etiqueta da Maria");
const cipher = createFileCipher(mocks.encryptionKey);

function storedLabel(format: "pdf" | "zpl", content: Buffer) {
  return {
    shipmentId: SHIPMENT_ID,
    orderId: ORDER_ID,
    externalOrderId: "2412ABC",
    format,
    contentEnc: cipher.encrypt(content, SHIPMENT_ID),
  };
}

const labelUrl = `https://app.example.test/api/pedidos/${ORDER_ID}/etiqueta`;

async function callRoute(method: "GET" | "POST", request: Request): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  if (handlers === undefined || typeof handlers === "function" || handlers[method] === undefined) {
    throw new Error(`The label route has no ${method} handler`);
  }
  const response: unknown = await Reflect.apply(handlers[method], undefined, [
    { request, params: { orderId: ORDER_ID } },
  ]);
  if (!(response instanceof Response)) {
    throw new Error("The label route gave no response");
  }
  return response;
}

const supplierRequest = () =>
  new Request(labelUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
    },
    body: `supplierId=supplier&shipmentId=${SHIPMENT_ID}&formato=pdf`,
  });

beforeEach(() => {
  mocks.put.mockReset();
  mocks.read.mockReset();
  mocks.printed.mockReset();
  mocks.loadMarketplaceLabel.mockReset();
  mocks.panelShipment.mockReset();
  mocks.panelShipment.mockResolvedValue(SHIPMENT_ID);
});

const sendFlood = () => resellerLabelUpload("tenant-flood", PDF.toString("base64"));

describe("resellerLabelUpload", () => {
  it("seals the file for its parcel only", () => {
    const upload = resellerLabelUpload("tenant-seal", PDF.toString("base64"));

    const sealed = upload.seal(SHIPMENT_ID);

    expect(upload).toMatchObject({ format: "pdf", sizeBytes: PDF.length });
    expect(sealed.includes("Maria")).toBe(false);
    expect(cipher.decrypt(sealed, SHIPMENT_ID)).toEqual(PDF);
    expect(() => cipher.decrypt(sealed, ORDER_ID)).toThrow("Não foi possível abrir este arquivo");
  });

  it.each([
    ["an empty file", ""],
    ["a web page renamed to PDF", Buffer.from("<html></html>").toString("base64")],
  ])("refuses %s", (_case, content) => {
    expect(() => resellerLabelUpload("tenant-refused", content)).toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );
  });

  it("stops an account that sends too many files", () => {
    for (let sent = 0; sent < 60; sent += 1) {
      sendFlood();
    }

    expect(sendFlood).toThrow(expect.objectContaining({ code: "RATE_LIMITED" }));
  });
});

describe("changeResellerLabel", () => {
  it("writes under the signed-in reseller's account", async () => {
    mocks.put.mockResolvedValue({ replaced: true });

    await changeResellerLabel("tenant", {
      orderId: ORDER_ID,
      shipmentId: SHIPMENT_ID,
      labelBase64: PDF.toString("base64"),
    });

    expect(mocks.put).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ tenantId: "tenant", orderId: ORDER_ID, shipmentId: SHIPMENT_ID }),
    );
  });
});

describe("label route of a sale typed by hand", () => {
  it("gives the supplier the reseller's file, uncached, and records the print", async () => {
    mocks.read.mockResolvedValue([storedLabel("pdf", PDF)]);

    const response = await callRoute("POST", supplierRequest());

    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "no-store",
      "content-disposition": 'inline; filename="etiqueta-pedido-2412ABC.pdf"',
      "content-type": "application/pdf",
      "x-content-type-options": "nosniff",
    });
    expect(mocks.read).toHaveBeenCalledWith({}, { tenantId: "tenant", orderId: ORDER_ID }, [
      SHIPMENT_ID,
    ]);
    expect(mocks.printed).toHaveBeenCalledWith({}, [
      { orderId: ORDER_ID, supplierShipmentId: SHIPMENT_ID },
    ]);
    expect(mocks.loadMarketplaceLabel).not.toHaveBeenCalled();
  });

  it("saves a Zebra label as a file, whatever printer was asked for", async () => {
    mocks.read.mockResolvedValue([storedLabel("zpl", Buffer.from("^XA^FDMaria^FS^XZ"))]);

    const response = await callRoute("POST", supplierRequest());

    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(await response.text()).toBe("^XA^FDMaria^FS^XZ");
  });

  it("falls to the marketplace's label when the parcel has no file", async () => {
    mocks.read.mockResolvedValue([]);
    mocks.loadMarketplaceLabel.mockResolvedValue({
      shipmentId: "shopee-1",
      trackingNumber: null,
      externalOrderId: "2412ABC",
      file: { format: "pdf", bytes: PDF },
    });

    const response = await callRoute("POST", supplierRequest());

    expect(response.status).toBe(200);
    expect(mocks.loadMarketplaceLabel).toHaveBeenCalledOnce();
  });

  it("lets the reseller see the file again without counting it as printed", async () => {
    mocks.read.mockResolvedValue([storedLabel("pdf", PDF)]);

    const response = await callRoute("GET", new Request(`${labelUrl}?envio=${SHIPMENT_ID}`));

    expect(response.status).toBe(200);
    expect(mocks.printed).not.toHaveBeenCalled();
  });

  it("is not found for a parcel that is not the reseller's", async () => {
    mocks.read.mockResolvedValue([]);

    const response = await callRoute("GET", new Request(`${labelUrl}?envio=${SHIPMENT_ID}`));

    expect(response.status).toBe(404);
    expect(mocks.loadMarketplaceLabel).not.toHaveBeenCalled();
  });
});
