import { LABEL_NOT_READY_CAUSE, marketplaceError } from "@sellbridge/marketplaces";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORDER_ID = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";

const mocks = vi.hoisted(() => ({
  recordLabelsWaiting: vi.fn<(...input: unknown[]) => Promise<void>>(),
  shopeePickupStep: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  getSupplierShipment: vi.fn<() => Promise<void>>(),
  recordLabelsPrinted: vi.fn<() => Promise<void>>(),
  recordLabelsWaiting: mocks.recordLabelsWaiting,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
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
  loadMarketplaceLabel: vi.fn<() => Promise<void>>(),
  shopeePickupStep: mocks.shopeePickupStep,
}));

import { LABEL_READER_HEADER } from "@/features/fulfillment/label-reader";
import { Route } from "@/routes/api/pedidos/$orderId/etiqueta";

function resellerLabelRequest(extraHeaders: Record<string, string> = {}): Request {
  return new Request(`https://app.example.test/api/pedidos/${ORDER_ID}/etiqueta`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
      ...extraHeaders,
    },
    body: "solicitar=revenda",
  });
}

beforeEach(() => {
  mocks.recordLabelsWaiting.mockReset();
  mocks.shopeePickupStep.mockReset();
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
