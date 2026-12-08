import { describe, expect, it, vi } from "vitest";
import { logger } from "@sellbridge/shared/logger";
import { isAppError } from "@sellbridge/shared/errors";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import {
  hasMarketplaceCause,
  isMarketplaceAuthError,
  isMarketplaceListingEndedError,
  isRetryableError,
  LABEL_NOT_READY_CAUSE,
} from "../errors.ts";
import type { PublishOptions, PublishProductInput, StoreCredentials } from "../types.ts";
import {
  CATEGORY_RESPONSE,
  CREATED_PRODUCT_RESPONSE,
  EMPTY_SUCCESS,
  IMAGE_RESPONSE,
  ORDER_ID,
  orderDetailResponse,
  orderSearchResponse,
  PACKAGE_ID,
  PRODUCT_ID,
  PRODUCT_RESPONSE,
  refusal,
  SHIPPING_DOCUMENT_RESPONSE,
  SHOP_CIPHER,
  SHOP_ID,
  SHOPS_RESPONSE,
  SKU_ID,
  tiktokOrder,
  TOKEN_RESPONSE,
  WAREHOUSE_ID,
  WAREHOUSES_RESPONSE,
} from "./fixtures/responses.ts";
import {
  APP_KEY,
  APP_SECRET,
  fakeTikTokShop,
  jsonResponse,
  type Responder,
} from "./testing/fake-tiktok-shop.ts";
import type { ResolveHost } from "./client.ts";
import type { DownloadFile } from "./image-download.ts";
import { createTikTokShopConnector, getTikTokShopShippingLabel } from "./tiktok-shop-connector.ts";

const API = "open-api.tiktokglobalshop.com";
const AUTH = "auth.tiktok-shops.com";
const IMAGE_HOST = "imagens.exemplo.com.br";
/** Inside the 5-minute window TikTok accepts for `timestamp`. */
const NOW = new Date("2026-11-13T12:00:00Z");
const STORE: StoreCredentials = { externalShopId: SHOP_ID, accessToken: "TTP_store_token" };

function imageResponse(): Response {
  return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
    headers: { "content-type": "image/jpeg" },
  });
}

function setup(routes: Record<string, Responder> = {}, publicHost = true) {
  const api = fakeTikTokShop({
    [`GET ${API}/authorization/202309/shops`]: () => jsonResponse(SHOPS_RESPONSE),
    ...routes,
  });
  const resolveHost = vi.fn<ResolveHost>(async () => [publicHost ? "93.184.216.34" : "10.0.0.5"]);
  const connector = createTikTokShopConnector({
    appKey: APP_KEY,
    appSecret: APP_SECRET,
    serviceId: "7123456789",
    fetchImplementation: api.fetchImplementation,
    retry: { retries: 0 },
    now: () => NOW,
    resolveHost,
    // The real download pins its connection to public addresses (image-download.test.ts).
    downloadImage: async (url) => {
      const response = await api.fetchImplementation(url.toString(), { method: "GET" });
      return {
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    },
  });
  return { ...api, connector, resolveHost };
}

function publishInput(overrides: Partial<PublishProductInput> = {}): PublishProductInput {
  return {
    idempotencyKey: "target-0001",
    title: "Chá verde 100 g",
    description: "Chá verde em folhas.\nColheita 2026 & embalagem <lacrada>.",
    priceCents: 5990,
    stock: 7,
    sku: "SKU-1",
    imageUrls: [`https://${IMAGE_HOST}/cha.jpg`],
    packageWeightGrams: 150,
    ...overrides,
  };
}

function publishOptions() {
  return {
    creationStartedAt: null,
    beforeCreate: vi.fn<() => Promise<void>>(async () => {}),
    creationRejected: vi.fn<() => Promise<void>>(async () => {}),
    creationAbsent: vi.fn<() => Promise<void>>(async () => {}),
  } satisfies PublishOptions;
}

const PUBLISH_ROUTES: Record<string, Responder> = {
  [`POST ${API}/product/202309/categories/recommend`]: () => jsonResponse(CATEGORY_RESPONSE),
  [`GET ${API}/logistics/202309/warehouses`]: () => jsonResponse(WAREHOUSES_RESPONSE),
  [`GET ${IMAGE_HOST}/cha.jpg`]: () => imageResponse(),
  [`POST ${API}/product/202309/images/upload`]: () => jsonResponse(IMAGE_RESPONSE),
  [`POST ${API}/product/202309/products`]: () => jsonResponse(CREATED_PRODUCT_RESPONSE),
};

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("TikTok Shop configuration", () => {
  it("stays not configured until app key, secret and service id are all set", () => {
    const missingService = createTikTokShopConnector({
      appKey: APP_KEY,
      appSecret: APP_SECRET,
      serviceId: " ",
    });
    const complete = createTikTokShopConnector({
      appKey: APP_KEY,
      appSecret: APP_SECRET,
      serviceId: "7123456789",
    });

    expect(missingService.isConfigured()).toBe(false);
    expect(complete.isConfigured()).toBe(true);
  });

  it("refuses to build a consent link without the service id", () => {
    const connector = createTikTokShopConnector({
      appKey: undefined,
      appSecret: undefined,
      serviceId: undefined,
    });

    expect(() => connector.getAuthorizationUrl({ state: "s", redirectUri: "https://x" })).toThrow(
      /não configurada/,
    );
  });
});

describe("TikTok Shop authorization", () => {
  it("sends the seller to the documented link with the service id and state only", () => {
    const { connector } = setup();

    const link = new URL(
      connector.getAuthorizationUrl({
        state: "state-1",
        redirectUri: "https://app.sellbridge.com.br/api/oauth/tiktok_shop/callback",
      }),
    );

    expect(`${link.origin}${link.pathname}`).toBe("https://services.tiktokshop.com/open/authorize");
    expect(link.searchParams.get("service_id")).toBe("7123456789");
    expect(link.searchParams.get("state")).toBe("state-1");
    expect(link.searchParams.has("redirect_uri")).toBe(false);
  });

  it("exchanges the code with grant_type authorized_code and connects the Brazilian shop", async () => {
    const { connector, calls } = setup({
      [`GET ${AUTH}/api/v2/token/get`]: () => jsonResponse(TOKEN_RESPONSE),
    });

    const result = await connector.exchangeCode({ code: "TTP_code", redirectUri: "https://x" });

    const tokenCall = calls[0];
    expect(tokenCall?.query.get("grant_type")).toBe("authorized_code");
    expect(tokenCall?.query.get("auth_code")).toBe("TTP_code");
    expect(tokenCall?.query.get("app_key")).toBe(APP_KEY);
    expect(result.shop).toEqual({ externalShopId: SHOP_ID, shopName: "Loja da Maria" });
    expect(result.tokens.refreshToken).toMatch(/^TTP_/);
    expect(result.tokens.expiresAt?.toISOString()).toBe(new Date(1660556783 * 1000).toISOString());
    expect(calls[1]?.accessTokenHeader).toBe(result.tokens.accessToken);
  });

  it("prefers the Brazilian shop when the authorization covers several markets", async () => {
    const shops = {
      ...SHOPS_RESPONSE,
      data: {
        shops: [
          { id: "1", name: "UK shop", region: "GB", cipher: "GB_cipher" },
          { id: SHOP_ID, name: "Loja BR", region: "BR", cipher: SHOP_CIPHER },
        ],
      },
    };
    const { connector } = setup({
      [`GET ${AUTH}/api/v2/token/get`]: () => jsonResponse(TOKEN_RESPONSE),
      [`GET ${API}/authorization/202309/shops`]: () => jsonResponse(shops),
    });

    const result = await connector.exchangeCode({ code: "TTP_code", redirectUri: "https://x" });

    expect(result.shop.externalShopId).toBe(SHOP_ID);
  });

  it("refreshes with grant_type refresh_token and keeps the new refresh token", async () => {
    const { connector, calls } = setup({
      [`GET ${AUTH}/api/v2/token/refresh`]: () => jsonResponse(TOKEN_RESPONSE),
    });

    const tokens = await connector.refreshTokens("TTP_old_refresh", STORE);

    expect(calls[0]?.query.get("grant_type")).toBe("refresh_token");
    expect(calls[0]?.query.get("refresh_token")).toBe("TTP_old_refresh");
    expect(tokens.refreshToken).toBe(TOKEN_RESPONSE.data.refresh_token);
  });

  it("explains a used or expired authorization code in Portuguese", async () => {
    const { connector } = setup({
      [`GET ${AUTH}/api/v2/token/get`]: () => jsonResponse(refusal(36004004, "Invalid auth code.")),
    });

    const error = await caught(connector.exchangeCode({ code: "old", redirectUri: "https://x" }));

    expect(isAppError(error) && error.message).toBe(
      "A autorização do TikTok Shop expirou antes de terminar. Conecte a loja de novo.",
    );
  });
});

describe("TikTok Shop publishing", () => {
  it("publishes a signed product with BRL price, weight, warehouse and uploaded photo", async () => {
    const { connector, calls } = setup(PUBLISH_ROUTES);
    const options = publishOptions();

    const listing = await connector.publishProduct(STORE, publishInput(), options);

    expect(listing).toEqual({ externalId: PRODUCT_ID, externalUrl: null, descriptionError: null });
    const create = calls.find((call) => call.path === "/product/202309/products");
    expect(create?.query.get("shop_cipher")).toBe(SHOP_CIPHER);
    expect(create?.accessTokenHeader).toBe(STORE.accessToken);
    expect(create?.json).toMatchObject({
      title: "Chá verde 100 g",
      description:
        "<p>Chá verde em folhas.</p><p>Colheita 2026 &amp; embalagem &lt;lacrada&gt;.</p>",
      category_id: "605254",
      main_images: [{ uri: IMAGE_RESPONSE.data.uri }],
      package_weight: { value: "150", unit: "GRAM" },
      idempotency_key: "target-0001",
      skus: [
        {
          seller_sku: "SKU-1",
          price: { amount: "59.90", currency: "BRL" },
          inventory: [{ warehouse_id: WAREHOUSE_ID, quantity: 7 }],
        },
      ],
    });
    expect(options.beforeCreate).toHaveBeenCalledOnce();
  });

  it("uploads the photo as multipart with the MAIN_IMAGE use case", async () => {
    const { connector, calls } = setup(PUBLISH_ROUTES);

    await connector.publishProduct(STORE, publishInput(), publishOptions());

    const upload = calls.find((call) => call.path === "/product/202309/images/upload");
    expect(upload?.form?.get("use_case")).toBe("MAIN_IMAGE");
    expect(upload?.form?.get("data")).toBeInstanceOf(Blob);
  });

  it("stops before calling TikTok when the product has no weight", async () => {
    const { connector, calls } = setup(PUBLISH_ROUTES);

    const error = await caught(
      connector.publishProduct(STORE, publishInput({ packageWeightGrams: null }), publishOptions()),
    );

    expect(isAppError(error) && error.message).toMatch(/peso da embalagem/);
    expect(calls).toHaveLength(0);
  });

  it("stops before calling TikTok when the description is empty", async () => {
    const { connector, calls } = setup(PUBLISH_ROUTES);

    const error = await caught(
      connector.publishProduct(STORE, publishInput({ description: " \n " }), publishOptions()),
    );

    expect(isAppError(error) && error.message).toMatch(/exige uma descrição/);
    expect(calls).toHaveLength(0);
  });

  it("refuses a photo hosted on a private address without fetching it", async () => {
    const { connector, calls } = setup(PUBLISH_ROUTES, false);

    const error = await caught(connector.publishProduct(STORE, publishInput(), publishOptions()));

    expect(isAppError(error) && error.message).toMatch(/foto 1/);
    expect(calls.some((call) => call.host === IMAGE_HOST)).toBe(false);
  });

  it("clears the creation guard and explains a definitive refusal in Portuguese", async () => {
    const { connector } = setup({
      ...PUBLISH_ROUTES,
      [`POST ${API}/product/202309/products`]: () =>
        jsonResponse(refusal(12052104, "property is required")),
    });
    const options = publishOptions();

    const error = await caught(connector.publishProduct(STORE, publishInput(), options));

    expect(isAppError(error) && error.message).toBe(
      "Faltam dados obrigatórios desta categoria no TikTok Shop. Já estamos vendo para completar o cadastro.",
    );
    expect(isRetryableError(error)).toBe(false);
    expect(options.creationRejected).toHaveBeenCalledOnce();
  });

  it("keeps the creation guard when the creation answer is a 5xx", async () => {
    const { connector } = setup({
      ...PUBLISH_ROUTES,
      [`POST ${API}/product/202309/products`]: () =>
        jsonResponse(refusal(36009003, "Internal error"), 503),
    });
    const options = publishOptions();

    const error = await caught(connector.publishProduct(STORE, publishInput(), options));

    expect(isRetryableError(error)).toBe(false);
    expect(options.creationRejected).not.toHaveBeenCalled();
  });

  it("reads the shop cipher once and reuses it for the next operations", async () => {
    const { connector, calls } = setup({
      ...PUBLISH_ROUTES,
      [`GET ${API}/product/202309/products/${PRODUCT_ID}`]: () => jsonResponse(PRODUCT_RESPONSE),
      [`POST ${API}/product/202309/products/${PRODUCT_ID}/prices/update`]: () =>
        jsonResponse(EMPTY_SUCCESS),
    });

    await connector.publishProduct(STORE, publishInput(), publishOptions());
    await connector.updateStockPrice(STORE, { externalId: PRODUCT_ID, priceCents: 6490 });

    const shopReads = calls.filter((call) => call.path === "/authorization/202309/shops");
    expect(shopReads).toHaveLength(1);
  });

  it("asks to reconnect when the shop is no longer authorized", async () => {
    const { connector } = setup({
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse({ code: 0, data: { shops: [] } }),
    });

    const error = await caught(connector.publishProduct(STORE, publishInput(), publishOptions()));

    expect(isMarketplaceAuthError(error)).toBe(true);
  });
});

describe("TikTok Shop stock, price and description", () => {
  const productPath = `/product/202309/products/${PRODUCT_ID}`;

  it("updates price and stock on the product's SKU and warehouse", async () => {
    const { connector, calls } = setup({
      [`GET ${API}${productPath}`]: () => jsonResponse(PRODUCT_RESPONSE),
      [`POST ${API}${productPath}/prices/update`]: () => jsonResponse(EMPTY_SUCCESS),
      [`POST ${API}${productPath}/inventory/update`]: () => jsonResponse(EMPTY_SUCCESS),
    });

    await connector.updateStockPrice(STORE, { externalId: PRODUCT_ID, priceCents: 6490, stock: 3 });

    const price = calls.find((call) => call.path.endsWith("/prices/update"));
    const stock = calls.find((call) => call.path.endsWith("/inventory/update"));
    expect(price?.json).toEqual({
      skus: [{ id: SKU_ID, price: { amount: "64.90", currency: "BRL" } }],
    });
    expect(stock?.json).toEqual({
      skus: [{ id: SKU_ID, inventory: [{ warehouse_id: WAREHOUSE_ID, quantity: 3 }] }],
    });
  });

  it("ends the listing for good when TikTok no longer has the product", async () => {
    const { connector } = setup({
      [`GET ${API}${productPath}`]: () =>
        jsonResponse(refusal(12052032, "The product does not exist")),
    });

    const error = await caught(
      connector.updateStockPrice(STORE, { externalId: PRODUCT_ID, stock: 1 }),
    );

    expect(isMarketplaceListingEndedError(error)).toBe(true);
  });

  it("sends the most TikTok accepts when the stock is larger", async () => {
    const { connector, calls } = setup({
      [`GET ${API}${productPath}`]: () => jsonResponse(PRODUCT_RESPONSE),
      [`POST ${API}${productPath}/inventory/update`]: () => jsonResponse(EMPTY_SUCCESS),
    });

    await connector.updateStockPrice(STORE, { externalId: PRODUCT_ID, stock: 1_500_000 });

    const stock = calls.find((call) => call.path.endsWith("/inventory/update"));
    expect(stock?.json).toEqual({
      skus: [{ id: SKU_ID, inventory: [{ warehouse_id: WAREHOUSE_ID, quantity: 999_999 }] }],
    });
  });

  it("refuses an invalid stock before sending the price", async () => {
    const { connector, calls } = setup({
      [`GET ${API}${productPath}`]: () => jsonResponse(PRODUCT_RESPONSE),
      [`POST ${API}${productPath}/prices/update`]: () => jsonResponse(EMPTY_SUCCESS),
    });

    const error = await caught(
      connector.updateStockPrice(STORE, { externalId: PRODUCT_ID, priceCents: 6490, stock: -1 }),
    );

    expect(isAppError(error)).toBe(true);
    expect(calls.some((call) => call.path.endsWith("/prices/update"))).toBe(false);
  });

  it("replaces the description through partial edit, as HTML", async () => {
    const { connector, calls } = setup({
      [`POST ${API}/product/202509/products/${PRODUCT_ID}/partial_edit`]: () =>
        jsonResponse(EMPTY_SUCCESS),
    });

    await connector.updateDescription(STORE, { externalId: PRODUCT_ID, plainText: "Novo texto" });

    const edit = calls.find((call) => call.path.endsWith("/partial_edit"));
    expect(edit?.json).toEqual({ description: "<p>Novo texto</p>" });
  });
});

describe("TikTok Shop request errors", () => {
  it("asks to reconnect when the access token expired", async () => {
    const { connector } = setup({
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse(refusal(105002, "Expired credentials")),
    });

    const error = await caught(connector.listOrders(STORE, NOW));

    expect(isMarketplaceAuthError(error)).toBe(true);
  });

  it("asks to reconnect when the access token header is refused", async () => {
    const { connector } = setup({
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse(
          refusal(36009004, "Invalid credentials. The x-tts-access-token header is invalid."),
        ),
    });

    const error = await caught(connector.listOrders(STORE, NOW));

    expect(isMarketplaceAuthError(error)).toBe(true);
  });

  it("treats the reused 36009004 code as a plain refusal when it is not about the token", async () => {
    const { connector } = setup({
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse(refusal(36009004, "Invalid timestamp.")),
    });

    const error = await caught(connector.listOrders(STORE, NOW));

    expect(isMarketplaceAuthError(error)).toBe(false);
    expect(isAppError(error) && error.message).toBe(
      "O TikTok Shop não aceitou. Tente de novo daqui a pouco.",
    );
    expect(isAppError(error) && error.details).toMatchObject({ causes: ["36009004"] });
  });

  it("retries later on the rate limit code", async () => {
    const { connector } = setup({
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse(refusal(36009002, "Too many requests")),
    });

    const error = await caught(connector.listOrders(STORE, NOW));

    expect(isRetryableError(error)).toBe(true);
  });

  it("is refused by the gateway when the signature is wrong", async () => {
    const api = fakeTikTokShop({
      [`GET ${API}/authorization/202309/shops`]: () => jsonResponse(SHOPS_RESPONSE),
    });
    const connector = createTikTokShopConnector({
      appKey: APP_KEY,
      appSecret: "another-secret",
      serviceId: "1",
      fetchImplementation: api.fetchImplementation,
      retry: { retries: 0 },
      now: () => NOW,
    });

    const error = await caught(connector.listOrders(STORE, NOW));

    expect(isAppError(error) && error.message).toBe(
      "O TikTok Shop não aceitou. Tente de novo daqui a pouco.",
    );
    expect(isAppError(error) && error.details).toMatchObject({ causes: ["106001"] });
  });
});

describe("TikTok Shop orders", () => {
  it("lists orders since a date across pages and counts one unit per line item", async () => {
    const second = tiktokOrder({ id: "576461413038785753", status: "IN_TRANSIT" });
    const { connector, calls } = setup({
      [`POST ${API}/order/202309/orders/search`]: (request) =>
        jsonResponse(
          request.query.get("page_token") === null
            ? orderSearchResponse([tiktokOrder()], "next-1")
            : orderSearchResponse([second], ""),
        ),
    });

    const { orders } = await connector.listOrders(STORE, new Date("2026-11-01T00:00:00Z"));

    expect(orders.map((order) => order.status)).toEqual(["paid", "shipped"]);
    expect(orders[0]).toMatchObject({
      externalOrderId: ORDER_ID,
      totalCents: 11980,
      marketplaceFeeCents: 0,
      items: [{ externalListingId: PRODUCT_ID, quantity: 2, unitPriceCents: 5990 }],
    });
    const searches = calls.filter((call) => call.path === "/order/202309/orders/search");
    expect(searches[0]?.json).toEqual({ create_time_ge: 1793491200 });
    expect(searches[1]?.query.get("page_token")).toBe("next-1");
  });

  it("skips an order it cannot read and keeps the others of the page", async () => {
    const readable = tiktokOrder({ id: "576461413038785753" });
    const { connector } = setup({
      [`POST ${API}/order/202309/orders/search`]: () =>
        jsonResponse(
          orderSearchResponse(
            [tiktokOrder({ payment: { currency: "IDR", total_amount: "5000" } }), readable],
            "",
          ),
        ),
    });

    const { orders } = await connector.listOrders(STORE, new Date("2026-11-01T00:00:00Z"));

    expect(orders.map((order) => order.externalOrderId)).toEqual(["576461413038785753"]);
  });

  it("reads the oldest orders first and says where to continue when it stops at its limit", async () => {
    let page = 0;
    const { connector, calls } = setup({
      [`POST ${API}/order/202309/orders/search`]: () => {
        page += 1;
        const orders = Array.from({ length: 50 }, (_, index) =>
          tiktokOrder({
            id: String(5_764_000_000 + page * 100 + index),
            create_time: 1_793_491_200 + page * 100 + index,
          }),
        );
        return jsonResponse(orderSearchResponse(orders, "next"));
      },
    });

    const batch = await connector.listOrders(STORE, new Date("2026-11-01T00:00:00Z"));

    const searches = calls.filter((call) => call.path === "/order/202309/orders/search");
    expect(searches[0]?.query.get("sort_order")).toBe("ASC");
    expect(batch.orders).toHaveLength(1000);
    expect(batch.resumeFrom?.getTime()).toBe((1_793_491_200 + 20 * 100 + 49) * 1000);
  });

  it("keeps units of the same SKU sold at different prices on their own lines", async () => {
    const line = tiktokOrder().line_items[0];
    const lines = [
      { ...line, id: "1", sale_price: "50.00" },
      { ...line, id: "2", sale_price: "25.00" },
      { ...line, id: "3", sale_price: "25.00" },
    ];
    const { connector } = setup({
      [`GET ${API}/order/202507/orders`]: () =>
        jsonResponse(orderDetailResponse([tiktokOrder({ line_items: lines })])),
    });

    const order = await connector.fetchOrder(STORE, ORDER_ID);

    expect(order.items.map((item) => [item.quantity, item.unitPriceCents])).toEqual([
      [1, 5000],
      [2, 2500],
    ]);
  });

  it("holds ON_HOLD orders as pending: the buyer may still cancel", async () => {
    const { connector } = setup({
      [`GET ${API}/order/202507/orders`]: () =>
        jsonResponse(orderDetailResponse([tiktokOrder({ status: "ON_HOLD" })])),
    });

    const order = await connector.fetchOrder(STORE, ORDER_ID);

    expect(order.status).toBe("pending");
  });

  it("refuses an order in another currency", async () => {
    const { connector } = setup({
      [`GET ${API}/order/202507/orders`]: () =>
        jsonResponse(
          orderDetailResponse([
            tiktokOrder({ payment: { currency: "IDR", total_amount: "5000" } }),
          ]),
        ),
    });

    const error = await caught(connector.fetchOrder(STORE, ORDER_ID));

    expect(isAppError(error) && error.message).toMatch(/outra moeda/);
  });

  it("tells support which field of an unexpected answer TikTok Shop changed", async () => {
    const { connector } = setup({
      [`GET ${API}/order/202507/orders`]: () =>
        jsonResponse({ code: 0, message: "Success", request_id: "r-1", data: { orders: "x" } }),
    });

    const problems = await problemsLoggedBy(() => caught(connector.fetchOrder(STORE, ORDER_ID)));

    expect(problems).toContainEqual(
      expect.objectContaining({
        event: "tiktok_shop.unexpected_response",
        message: 'Campo "orders" fora do formato esperado em /order/202507/orders',
      }),
    );
  });

  it("reads the order the webhook named, with its id in the query", async () => {
    const { connector, calls } = setup({
      [`GET ${API}/order/202507/orders`]: () => jsonResponse(orderDetailResponse([tiktokOrder()])),
    });

    await connector.fetchOrder(STORE, ORDER_ID);

    expect(calls.at(-1)?.query.get("ids")).toBe(ORDER_ID);
  });
});

function documentAt(url: string): Responder {
  return () =>
    jsonResponse({
      ...SHIPPING_DOCUMENT_RESPONSE,
      data: { ...SHIPPING_DOCUMENT_RESPONSE.data, doc_url: url },
    });
}

describe("TikTok Shop shipping label", () => {
  const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 etiqueta");

  function labelSetup(
    documentResponder: Responder,
    order = tiktokOrder(),
    file: { status: number; bytes: Uint8Array<ArrayBuffer> } = { status: 200, bytes: PDF_BYTES },
  ) {
    const api = fakeTikTokShop({
      [`GET ${API}/authorization/202309/shops`]: () => jsonResponse(SHOPS_RESPONSE),
      [`GET ${API}/order/202507/orders`]: () => jsonResponse(orderDetailResponse([order])),
      [`GET ${API}/fulfillment/202309/packages/${PACKAGE_ID}/shipping_documents`]:
        documentResponder,
    });
    const downloadFile = vi.fn<DownloadFile>(async () => ({
      status: file.status,
      contentType: "application/pdf",
      bytes: file.bytes,
    }));
    const config = {
      appKey: APP_KEY,
      appSecret: APP_SECRET,
      serviceId: "1",
      fetchImplementation: api.fetchImplementation,
      retry: { retries: 0 },
      now: () => NOW,
      downloadFile,
    };
    return { api, config, downloadFile };
  }

  it("downloads the PDF label of the order's package", async () => {
    const { api, config, downloadFile } = labelSetup(() =>
      jsonResponse(SHIPPING_DOCUMENT_RESPONSE),
    );

    const label = await getTikTokShopShippingLabel(config, STORE, ORDER_ID);

    expect(label).toEqual({ bytes: PDF_BYTES, packageId: PACKAGE_ID });
    expect(downloadFile.mock.calls[0]?.[0].href).toBe(SHIPPING_DOCUMENT_RESPONSE.data.doc_url);
    const document = api.calls.at(-1);
    expect(document?.query.get("document_type")).toBe("SHIPPING_LABEL");
    expect(document?.query.get("document_format")).toBe("PDF");
  });

  it("marks a label TikTok has not made yet as not released", async () => {
    const { config } = labelSetup(() =>
      jsonResponse(
        refusal(21023035, "Please arrange shipment before retrieving the shipping document."),
      ),
    );

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isAppError(error) && error.message).toBe(
      "Organize o envio do pedido no TikTok Shop antes de baixar a etiqueta.",
    );
    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
  });

  it("marks an order without a package yet as not released", async () => {
    const { config } = labelSetup(
      () => jsonResponse(SHIPPING_DOCUMENT_RESPONSE),
      tiktokOrder({ packages: [] }),
    );

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
  });

  it("keeps any other refusal as it is, without the not-released mark", async () => {
    const { config } = labelSetup(() =>
      jsonResponse(refusal(21042102, "Package has been picked up.")),
    );

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isAppError(error) && error.message).toBe(
      "A etiqueta não pode mais ser impressa: o pacote já foi coletado.",
    );
    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(false);
  });

  it.each([
    ["a host outside TikTok's domains", "https://etiquetas.exemplo.com/label.pdf"],
    ["a look-alike host", "https://bytedance.net.exemplo.com/label.pdf"],
    ["plain http", "http://magelng.bytedance.net/label.pdf"],
  ])("never downloads a label link on %s", async (_case, url) => {
    const { config, downloadFile } = labelSetup(documentAt(url));

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isAppError(error)).toBe(true);
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("accepts a label link on a subdomain of TikTok's domains", async () => {
    const { config } = labelSetup(documentAt("https://sf16-sg.tiktokcdn.com/obj/label.pdf"));

    const label = await getTikTokShopShippingLabel(config, STORE, ORDER_ID);

    expect(label.bytes).toEqual(PDF_BYTES);
  });

  it("refuses a download that is not a PDF", async () => {
    const { config } = labelSetup(() => jsonResponse(SHIPPING_DOCUMENT_RESPONSE), tiktokOrder(), {
      status: 200,
      bytes: new TextEncoder().encode("<html>expirado</html>"),
    });

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isRetryableError(error)).toBe(true);
  });

  it("refuses a download TikTok's host did not answer with 200", async () => {
    const { config } = labelSetup(() => jsonResponse(SHIPPING_DOCUMENT_RESPONSE), tiktokOrder(), {
      status: 403,
      bytes: PDF_BYTES,
    });

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isAppError(error) && error.message).toBe(
      "Não foi possível baixar a etiqueta do TikTok Shop. Tente de novo em alguns minutos.",
    );
  });

  it("turns a failed connection into a retryable label error", async () => {
    const { config, downloadFile } = labelSetup(() => jsonResponse(SHIPPING_DOCUMENT_RESPONSE));
    downloadFile.mockRejectedValueOnce(new Error("socket hang up"));

    const error = await caught(getTikTokShopShippingLabel(config, STORE, ORDER_ID));

    expect(isRetryableError(error)).toBe(true);
  });
});

describe("TikTok Shop failure logs", () => {
  it("logs the path of a refused token call, without the app secret or the code", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { connector } = setup({
      [`GET ${AUTH}/api/v2/token/get`]: () => jsonResponse(refusal(36004004, "Invalid auth code.")),
    });

    await caught(connector.exchangeCode({ code: "TTP_used_code", redirectUri: "https://x" }));

    expect(warn).toHaveBeenCalledWith(
      "tiktok_shop.refused",
      expect.objectContaining({ path: "/api/v2/token/get", code: 36004004 }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(APP_SECRET);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("TTP_used_code");
    warn.mockRestore();
  });

  it("logs why an authorization without a shop cannot connect", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { connector } = setup({
      [`GET ${AUTH}/api/v2/token/get`]: () => jsonResponse(TOKEN_RESPONSE),
      [`GET ${API}/authorization/202309/shops`]: () =>
        jsonResponse({ ...SHOPS_RESPONSE, data: { shops: [] } }),
    });

    await caught(connector.exchangeCode({ code: "TTP_code", redirectUri: "https://x" }));

    expect(warn).toHaveBeenCalledWith("tiktok_shop.connect_refused", { reason: "no_shop" });
    warn.mockRestore();
  });
});
