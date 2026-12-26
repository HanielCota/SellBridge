import {
  LABEL_NOT_READY_CAUSE,
  LABEL_WAIT_STEP_CAUSES,
  marketplaceError,
} from "@sellbridge/marketplaces";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORDER_ID = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";

const SENDER = {
  street: "Rua das Fábricas",
  number: "250",
  complement: "",
  neighborhood: "Centro",
  city: "Divinópolis",
  state: "MG",
  cep: "35500024",
};

const mocks = vi.hoisted(() => ({
  recordLabelsWaiting: vi.fn<(...input: unknown[]) => Promise<void>>(),
  shopeePickupStep: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  loadMarketplaceLabel: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  supplierShipsOrder: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  getSupplierShipment: vi.fn<() => Promise<void>>(),
  supplierShipsOrder: mocks.supplierShipsOrder,
  recordLabelsPrinted: vi.fn<() => Promise<void>>(),
  recordLabelsWaiting: mocks.recordLabelsWaiting,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: { TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") },
}));
vi.mock("@/lib/server/app-origin", () => ({ appOriginFor: () => "https://app.example.test" }));
vi.mock("@/lib/server/tenant-session", () => ({
  requireSellerRequest: async () => ({ tenantId: "tenant" }),
}));
vi.mock("@/lib/server/panel-label-access", () => ({
  assertSupplierLabelAvailable: vi.fn<() => void>(),
  panelLabelIds: () => null,
  panelLabelShipmentId: vi.fn<() => Promise<string>>(),
}));
vi.mock("@/features/fulfillment/marketplace.server", () => ({
  loadMarketplaceLabel: mocks.loadMarketplaceLabel,
  shopeePickupStep: mocks.shopeePickupStep,
}));

import { senderToRegisterMessage } from "@/features/fulfillment/shopee-pickup";
import { LABEL_READER_HEADER } from "@/features/fulfillment/label-reader";
import { Route } from "@/routes/api/pedidos/$orderId/etiqueta";

function resellerLabelRequest(
  extraHeaders: Record<string, string> = {},
  body = "solicitar=revenda",
): Request {
  return new Request(`https://app.example.test/api/pedidos/${ORDER_ID}/etiqueta`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
      ...extraHeaders,
    },
    body,
  });
}

function shopeeStillMakingTheDocument() {
  return marketplaceError("A Shopee ainda está preparando a etiqueta.", {
    retryable: true,
    causes: [LABEL_NOT_READY_CAUSE, LABEL_WAIT_STEP_CAUSES.document_processing],
  });
}

beforeEach(() => {
  mocks.recordLabelsWaiting.mockReset();
  mocks.shopeePickupStep.mockReset();
  mocks.loadMarketplaceLabel.mockReset();
  mocks.supplierShipsOrder.mockReset();
  mocks.supplierShipsOrder.mockResolvedValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("label route", () => {
  it("records the label as waiting and keeps the tab asking again when Shopee is still preparing it", async () => {
    mocks.shopeePickupStep.mockRejectedValue(
      marketplaceError("A Shopee ainda está preparando a etiqueta.", {
        retryable: true,
        causes: [LABEL_NOT_READY_CAUSE],
      }),
    );
    const post = Route.options.server?.handlers;
    if (post === undefined || typeof post === "function" || post.POST === undefined) {
      throw new Error("The label route has no POST handler");
    }

    const response: unknown = await Reflect.apply(post.POST, undefined, [
      { request: resellerLabelRequest(), params: { orderId: ORDER_ID } },
    ]);

    expect(response).toBeInstanceOf(Response);
    const page = response instanceof Response ? await response.text() : "";
    expect(response instanceof Response ? response.status : null).toBe(202);
    expect(page).toContain("Ela abre nesta aba sozinha");
    expect(page).toContain('<input type="hidden" name="solicitar" value="revenda">');
    expect(page).toContain('<input type="hidden" name="tentativa" value="2">');
    expect(mocks.recordLabelsWaiting).toHaveBeenCalledWith({}, [ORDER_ID]);
  });

  it("shows the seller's step in the tab when the label waits on the seller, not the waiting page", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockRejectedValue(
      marketplaceError(
        "O pedido ainda não tem pacote no TikTok Shop. Organize o envio no TikTok Shop antes de baixar a etiqueta.",
        { retryable: false, causes: [LABEL_NOT_READY_CAUSE] },
      ),
    );

    const response = await postLabel(resellerLabelRequest());

    const page = await response.text();
    expect(response.status).not.toBe(202);
    expect(page).toContain("Organize o envio no TikTok Shop");
    expect(warn).toHaveBeenCalledWith(
      "web.label_refused",
      expect.objectContaining({ code: "EXTERNAL_PROVIDER", notReleased: true }),
    );
    expect(page).not.toContain("Ela abre nesta aba sozinha");
    expect(mocks.recordLabelsWaiting).toHaveBeenCalledWith({}, [ORDER_ID]);
  });

  it("tells the forward window the label is still being prepared so it waits instead of failing", async () => {
    mocks.shopeePickupStep.mockRejectedValue(
      marketplaceError("A Shopee ainda está preparando a etiqueta.", {
        retryable: true,
        causes: [LABEL_NOT_READY_CAUSE],
      }),
    );

    const response = await postLabel(resellerLabelRequest({ [LABEL_READER_HEADER]: "1" }));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ kind: "waiting" });
    expect(mocks.recordLabelsWaiting).toHaveBeenCalledWith({}, [ORDER_ID]);
  });

  it("tells the forward window why a label waiting on the seller cannot come yet, instead of waiting", async () => {
    mocks.shopeePickupStep.mockRejectedValue(
      marketplaceError(
        "O pedido ainda não tem pacote no TikTok Shop. Organize o envio no TikTok Shop antes de baixar a etiqueta.",
        { retryable: false, causes: [LABEL_NOT_READY_CAUSE] },
      ),
    );

    const response = await postLabel(resellerLabelRequest({ [LABEL_READER_HEADER]: "1" }));

    expect(response.status).not.toBe(202);
    expect(await response.json()).toEqual({
      kind: "refused",
      message:
        "O pedido ainda não tem pacote no TikTok Shop. Organize o envio no TikTok Shop antes de baixar a etiqueta.",
    });
  });

  it("answers the forward window with the refusal reason as data, not a page", async () => {
    mocks.shopeePickupStep.mockRejectedValue(
      marketplaceError("A Shopee recusou a etiqueta. Confira o envio na Central do Vendedor.", {
        retryable: false,
      }),
    );

    const response = await postLabel(resellerLabelRequest({ [LABEL_READER_HEADER]: "1" }));

    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({
      kind: "refused",
      message: "A Shopee recusou a etiqueta. Confira o envio na Central do Vendedor.",
    });
  });

  it("tells the forward window that Shopee wants the pickup confirmed first", async () => {
    mocks.shopeePickupStep.mockResolvedValue({
      kind: "confirm",
      confirmation: { externalOrderId: "261201QMVW46EB", shopName: "Loja", choice: {} },
    });

    const response = await postLabel(resellerLabelRequest({ [LABEL_READER_HEADER]: "1" }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ kind: "pickup" });
  });
});

describe("label that never comes out", () => {
  it("tells support in Problemas when the label is still not out at the last automatic check", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockRejectedValue(shopeeStillMakingTheDocument());

    await postLabel(resellerLabelRequest({}, "solicitar=revenda&tentativa=20"));

    expect(warn).toHaveBeenCalledWith(
      "web.label_slow",
      expect.objectContaining({
        tenantId: "tenant",
        orderId: ORDER_ID,
        problemKey: ORDER_ID,
        reader: false,
        reason: expect.stringContaining("não terminou de montar o arquivo da etiqueta"),
      }),
    );
  });

  it("tells support when the forward window reaches its last check too", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockRejectedValue(shopeeStillMakingTheDocument());

    await postLabel(
      resellerLabelRequest({ [LABEL_READER_HEADER]: "1" }, "solicitar=revenda&tentativa=20"),
    );

    expect(warn).toHaveBeenCalledWith(
      "web.label_slow",
      expect.objectContaining({ orderId: ORDER_ID, reader: true }),
    );
  });

  it("does not bother support while the automatic checks are still running", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockRejectedValue(shopeeStillMakingTheDocument());

    await postLabel(resellerLabelRequest({}, "solicitar=revenda&tentativa=5"));

    expect(warn).not.toHaveBeenCalledWith("web.label_slow", expect.anything());
  });

  it("asks Shopee for a new label document only when the reseller asked for it", async () => {
    mocks.shopeePickupStep.mockResolvedValue({ kind: "proceed", pickup: undefined });
    mocks.loadMarketplaceLabel.mockRejectedValue(shopeeStillMakingTheDocument());

    await postLabel(resellerLabelRequest({}, "solicitar=revenda&tentativa=1&pedir_de_novo=1"));
    await postLabel(resellerLabelRequest({}, "solicitar=revenda&tentativa=2"));

    expect(mocks.loadMarketplaceLabel).toHaveBeenNthCalledWith(
      1,
      "tenant",
      ORDER_ID,
      expect.objectContaining({ renewDocument: true }),
    );
    expect(mocks.loadMarketplaceLabel).toHaveBeenNthCalledWith(
      2,
      "tenant",
      ORDER_ID,
      expect.objectContaining({ renewDocument: false }),
    );
  });
});

describe("reseller label request", () => {
  it("shows the supplier's address to register and keeps it out of the log", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockResolvedValue({ kind: "proceed", pickup: undefined });
    mocks.loadMarketplaceLabel.mockRejectedValue(
      conflictError(senderToRegisterMessage("Loja Centro", SENDER)),
    );

    const response = await postLabel(resellerLabelRequest());

    expect(await response.text()).toContain("Rua das Fábricas, 250");
    expect(warn).toHaveBeenCalledWith(
      "web.label_refused",
      expect.objectContaining({
        orderId: ORDER_ID,
        tenantId: "tenant",
        reason: expect.stringMatching(/coleta e devolução\. Nenhuma etiqueta foi gerada\.$/),
      }),
    );
  });

  it.each([
    ["the tab", {}],
    ["the forward window", { [LABEL_READER_HEADER]: "1" }],
  ])("records a label stopped by the missing pickup address in %s", async (_place, headers) => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    mocks.shopeePickupStep.mockResolvedValue({
      kind: "missing",
      missing: {
        externalOrderId: "261201QMVW46EB",
        shopName: "Loja Centro",
        supplierAddress: ["Rua das Fábricas, 250"],
        ambiguous: false,
      },
    });

    const response = await postLabel(resellerLabelRequest(headers));

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("Rua das Fábricas, 250");
    expect(warn).toHaveBeenCalledExactlyOnceWith("web.label_refused", {
      status: 409,
      code: "CONFLICT",
      orderId: ORDER_ID,
      problemKey: ORDER_ID,
      tenantId: "tenant",
      reason:
        "A loja Loja Centro não tem o endereço atual do fornecedor para a coleta na Shopee. Nenhuma etiqueta foi gerada.",
    });
  });

  it("leaves a supplier's parcel to the supplier and does not reach Shopee", async () => {
    mocks.supplierShipsOrder.mockResolvedValue(true);

    const response = await postLabel(resellerLabelRequest());

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("O fornecedor gera a etiqueta da Shopee deste pedido");
    expect(mocks.supplierShipsOrder).toHaveBeenCalledWith({}, "tenant", ORDER_ID);
    expect(mocks.shopeePickupStep).not.toHaveBeenCalled();
    expect(mocks.loadMarketplaceLabel).not.toHaveBeenCalled();
  });
});

async function postLabel(request: Request): Promise<Response> {
  const handlers = Route.options.server?.handlers;
  if (handlers === undefined || typeof handlers === "function" || handlers.POST === undefined) {
    throw new Error("The label route has no POST handler");
  }
  const response: unknown = await Reflect.apply(handlers.POST, undefined, [
    { request, params: { orderId: ORDER_ID } },
  ]);
  if (response instanceof Response) {
    return response;
  }
  throw new Error("The label route did not answer with a Response");
}
