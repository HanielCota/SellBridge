import { createHmac } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { logger } from "@sellbridge/shared/logger";
import {
  finalFailureMessage,
  hasMarketplaceCause,
  isMarketplaceAuthError,
  isRetryableError,
  LABEL_NOT_READY_CAUSE,
  marketplaceIssues,
} from "../errors.ts";
import type {
  MarketplaceConnector,
  ShopeeListingModel,
  ShopeeModelPublishOptions,
} from "../types.ts";
import type { DownloadImage } from "../tiktok-shop/image-download.ts";
import {
  createShopeeConnector,
  getShopeeShippingLabel,
  readShopeeAttributeQuestions,
  readShopeePickupOptions,
} from "./shopee-connector.ts";
import { PICKUP_CONFIRMATION_CAUSE } from "./shipping.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-11-26T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const CALLBACK = "https://sellbridge.test/api/webhooks/shopee";
const SERIAL = "261126E81SYYKE";
const PACKAGE = "60489687088750";
const ITEM_ID = 3_000_142_341;
const PRODUCT = {
  idempotencyKey: "target-123",
  title: "Mochila de viagem azul",
  description: "Mochila de viagem esportiva com bolsos internos.",
  priceCents: 10_990,
  sku: "MOCHILA-AZUL",
  stock: 3,
  imageUrls: ["https://images.example.com/mochila.png"],
  packageWeightGrams: 650,
  mercadoLivreAttributes: {
    COLOR: "Azul",
    BRAND: "Marca Exemplo",
    SELLER_PACKAGE_HEIGHT: "30 cm",
    SELLER_PACKAGE_WIDTH: "12 cm",
    SELLER_PACKAGE_LENGTH: "45 cm",
  },
  productFiscal: { ncm: "42029200", origin: 0, unit: "UN", cest: null },
} as const;

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function setup(routes: Record<string, Responder> = {}) {
  const api = fakeShopee(routes);
  const config = {
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    webhookUrl: CALLBACK,
    fetchImplementation: api.fetchImplementation,
    now: () => NOW,
    sleep: vi.fn<(milliseconds: number) => Promise<void>>(async () => {}),
    retry: { retries: 0 },
    downloadImage: vi.fn<DownloadImage>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    })),
  };
  return { ...api, config, connector: createShopeeConnector(config) };
}

function publishHooks() {
  return {
    creationStartedAt: null,
    beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
    creationRejected: vi.fn<() => Promise<void>>(),
    creationAbsent: vi.fn<() => Promise<void>>(),
  };
}

function itemStatus(status: string) {
  return success({ item_list: [{ item_id: ITEM_ID, item_status: status }] });
}

const catalogRoutes = {
  "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
  "GET /api/v2/logistics/get_channel_list": () =>
    success({
      logistics_channel_list: [
        { logistics_channel_id: 90001, enabled: true, fee_type: "SIZE_INPUT" },
        { logistics_channel_id: 90002, enabled: false, fee_type: "FIXED_DEFAULT_PRICE" },
      ],
    }),
  "POST /api/v2/media_space/upload_image": () => success({ image_info: { image_id: "cover-1" } }),
  "GET /api/v2/product/get_item_limit": () => itemLimits("Flexible"),
  "GET /api/v2/product/category_recommend": () => success({ category_id: [100_021] }),
  "GET /api/v2/product/get_category": () =>
    success({
      category_list: [
        { category_id: 100_001, parent_category_id: 0, has_children: true },
        { category_id: 100_021, parent_category_id: 100_001, has_children: false },
      ],
    }),
  "GET /api/v2/product/get_attribute_tree": () =>
    success({
      list: [
        {
          category_id: 100_021,
          attribute_tree: [
            {
              attribute_id: 30,
              name: "Colour family",
              multi_lang: [{ language: "pt-br", value: "Cor" }],
              mandatory: true,
              attribute_info: { input_type: 1 },
              attribute_value_list: [{ value_id: 15, name: "Azul" }],
            },
          ],
        },
      ],
    }),
  "GET /api/v2/product/get_brand_list": () =>
    success({
      brand_list: [{ brand_id: 50, original_brand_name: "Marca Exemplo" }],
      has_next_page: false,
    }),
};

function itemLimits(gtinRule: string, response: Record<string, unknown> = {}) {
  return jsonResponse({
    request_id: "req-limit",
    error: "",
    response: {
      item_name_length_limit: { min_limit: 1, max_limit: 120 },
      item_description_length_limit: { min_limit: 1, max_limit: 3000 },
      item_image_count_limit: { min_limit: 1, max_limit: 9 },
      tier_variation_option_length_limit: { min_limit: 1, max_limit: 20 },
      ...response,
    },
    gtin_limit: { gtin_validation_rule: gtinRule },
  });
}

function successfulUpdate() {
  return success({ failure_list: [], success_list: [{ model_id: 0 }] });
}

function publishModels(
  connector: MarketplaceConnector,
  models: ShopeeListingModel[],
  options: ShopeeModelPublishOptions,
) {
  if (!connector.publishShopeeModels) {
    throw new Error("Shopee model publishing is unavailable");
  }

  return connector.publishShopeeModels(STORE, PRODUCT, models, options);
}

function itemStatusRefusal() {
  return refusal("product.error_param_item_status", "Item status error", 400);
}

function groupHooks(overrides: Partial<ShopeeModelPublishOptions> = {}) {
  return {
    ...publishHooks(),
    variationsStarted: false,
    beforeInitVariations: vi.fn<() => Promise<void>>(async () => {}),
    variationsRejected: vi.fn<() => Promise<void>>(async () => {}),
    recordModels: vi.fn<ShopeeModelPublishOptions["recordModels"]>(async () => {}),
    ...overrides,
  };
}

function stillBeingCreated() {
  return refusal(
    "product.error_busi",
    "The item is still being created. Please wait 5 seconds before creating variation.",
  );
}

function activated() {
  return success({ success_list: [{ item_id: ITEM_ID, unlist: false }] });
}

const RENAMED_COLOR_MODELS = [
  { targetId: "first", color: "Rosa Bebê", size: null, priceCents: 7990, stock: 3 },
  { targetId: "second", color: "Verde Água", size: null, priceCents: 7990, stock: 2 },
];

function modelsShownAs(colors: readonly string[], rows: readonly Record<string, unknown>[]) {
  let initialized = false;
  return setup({
    ...catalogRoutes,
    "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    "GET /api/v2/product/get_model_list": () =>
      success(
        initialized
          ? {
              standardise_tier_variation: [
                {
                  variation_name: "Cor",
                  variation_option_list: colors.map((name) => ({
                    variation_option_name: name,
                  })),
                },
              ],
              model: rows,
            }
          : { model: [{ model_id: 0 }] },
      ),
    "POST /api/v2/product/init_tier_variation": () => {
      initialized = true;
      return success({});
    },
    "POST /api/v2/product/unlist_item": () => activated(),
  });
}

describe("Shopee listing and stock", () => {
  it("publishes one hidden parent, records every variation, then activates the listing", async () => {
    const models = [
      { targetId: "first", color: "Azul", size: "38", priceCents: 10990, stock: 3 },
      { targetId: "second", color: "Azul", size: "39", priceCents: 11990, stock: 0 },
      { targetId: "third", color: "Rosa", size: "38", priceCents: 12990, stock: 2 },
      { targetId: "fourth", color: "Rosa", size: "39", priceCents: 13990, stock: 1 },
    ];
    const tiers = [
      { name: "Cor", option_list: [{ option: "Azul" }, { option: "Rosa" }] },
      { name: "Tamanho", option_list: [{ option: "38" }, { option: "39" }] },
    ];
    const recordModels = vi.fn<ShopeeModelPublishOptions["recordModels"]>(async () => {});
    let initialized = false;
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
      "GET /api/v2/product/get_model_list": () =>
        success(
          initialized
            ? {
                tier_variation: tiers,
                model: models
                  .map((model, index) => ({
                    model_id: 65 + index,
                    model_sku: `SB-${model.targetId}`,
                    tier_index: [Math.floor(index / 2), index % 2],
                  }))
                  .toReversed(),
              }
            : { model: [{ model_id: 0 }] },
        ),
      "POST /api/v2/product/init_tier_variation": () => {
        initialized = true;
        return success({});
      },
      "POST /api/v2/product/unlist_item": () => {
        expect(recordModels).toHaveBeenCalledOnce();
        return success({ success_list: [{ item_id: ITEM_ID, unlist: false }] });
      },
      "POST /api/v2/product/update_stock": () => success({ success_list: [{ model_id: 66 }] }),
      "POST /api/v2/product/update_price": () => success({ success_list: [{ model_id: 66 }] }),
    });
    const result = await publishModels(connector, models, {
      ...publishHooks(),
      variationsStarted: false,
      beforeInitVariations: vi.fn<() => Promise<void>>(async () => {}),
      variationsRejected: vi.fn<() => Promise<void>>(async () => {}),
      recordModels,
    });

    expect(result.map(({ externalId }) => externalId)).toEqual(
      [65, 66, 67, 68].map((modelId) => `${ITEM_ID}:${modelId}`),
    );
    expect(calls.filter(({ path }) => path.endsWith("/add_item")).map(({ json }) => json)).toEqual([
      expect.objectContaining({ item_status: "UNLIST", seller_stock: [{ stock: 0 }] }),
    ]);
    expect(calls.find(({ path }) => path.endsWith("/init_tier_variation"))?.json).toMatchObject({
      item_id: ITEM_ID,
      standardise_tier_variation: tiers.map(({ name, option_list }) => ({
        variation_id: 0,
        variation_group_id: 0,
        variation_name: name,
        variation_option_list: option_list.map(({ option }) => ({
          variation_option_id: 0,
          variation_option_name: option,
        })),
      })),
      model: [
        { tier_index: [0, 0], seller_stock: [{ stock: 3 }], original_price: 109.9 },
        { tier_index: [0, 1], seller_stock: [{ stock: 0 }], original_price: 119.9 },
        { tier_index: [1, 0], seller_stock: [{ stock: 2 }], original_price: 129.9 },
        { tier_index: [1, 1], seller_stock: [{ stock: 1 }], original_price: 139.9 },
      ],
    });
    expect(calls.at(-1)?.json).toEqual({ item_list: [{ item_id: ITEM_ID, unlist: false }] });
    await connector.updateStockPrice(STORE, {
      externalId: `${ITEM_ID}:66`,
      stock: 4,
      priceCents: 9990,
    });
    expect(calls.slice(-2).map(({ json }) => json)).toEqual([
      { item_id: ITEM_ID, stock_list: [{ model_id: 66, seller_stock: [{ stock: 4 }] }] },
      { item_id: ITEM_ID, price_list: [{ model_id: 66, original_price: 99.9 }] },
    ]);
  });

  it("shows each colour's photo on its option and reads the standardised variations back", async () => {
    const colorPhoto = PRODUCT.imageUrls[0];
    const models = [
      { targetId: "first", color: "Pink", size: "26/27", priceCents: 7990, stock: 3 },
      { targetId: "second", color: "Rosa Bebê", size: "26/27", priceCents: 7990, stock: 2 },
    ].map((model) => ({ ...model, colorImageUrl: colorPhoto }));
    let initialized = false;
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
      "GET /api/v2/product/get_model_list": () =>
        success(
          initialized
            ? {
                standardise_tier_variation: [
                  {
                    variation_name: "Cor",
                    variation_option_list: [
                      { variation_option_name: "Pink" },
                      { variation_option_name: "Rosa Bebê" },
                    ],
                  },
                  {
                    variation_name: "Tamanho",
                    variation_option_list: [{ variation_option_name: "26/27" }],
                  },
                ],
                model: models.map((model, index) => ({
                  model_id: 80 + index,
                  model_sku: `SB-${model.targetId}`,
                  tier_index: [index, 0],
                })),
              }
            : { model: [{ model_id: 0 }] },
        ),
      "POST /api/v2/product/init_tier_variation": () => {
        initialized = true;
        return success({});
      },
      "POST /api/v2/product/unlist_item": () =>
        success({ success_list: [{ item_id: ITEM_ID, unlist: false }] }),
    });

    const result = await publishModels(connector, models, {
      ...publishHooks(),
      variationsStarted: false,
      beforeInitVariations: vi.fn<() => Promise<void>>(async () => {}),
      variationsRejected: vi.fn<() => Promise<void>>(async () => {}),
      recordModels: vi.fn<ShopeeModelPublishOptions["recordModels"]>(async () => {}),
    });

    expect(result.map(({ externalId }) => externalId)).toEqual([`${ITEM_ID}:80`, `${ITEM_ID}:81`]);
    const sent = calls.find(({ path }) => path.endsWith("/init_tier_variation"))?.json;
    expect(sent).toMatchObject({
      standardise_tier_variation: [
        {
          variation_name: "Cor",
          variation_option_list: [
            { variation_option_name: "Pink", image_id: "cover-1" },
            { variation_option_name: "Rosa Bebê", image_id: "cover-1" },
          ],
        },
        { variation_name: "Tamanho", variation_option_list: [{ variation_option_name: "26/27" }] },
      ],
    });
  });

  it("confirms the variations when Shopee gives back their names in another case or spacing", async () => {
    const models = [
      { targetId: "first", color: "Rosa Bebê", size: "P", priceCents: 7990, stock: 3 },
      { targetId: "second", color: "Rosa Bebê", size: "M", priceCents: 7990, stock: 2 },
    ];
    let initialized = false;
    const { connector } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
      "GET /api/v2/product/get_model_list": () =>
        success(
          initialized
            ? {
                standardise_tier_variation: [
                  {
                    variation_name: "Color",
                    variation_option_list: [{ variation_option_name: "ROSA  BEBÊ " }],
                  },
                  {
                    variation_name: "tamanho",
                    variation_option_list: [
                      { variation_option_name: "p" },
                      { variation_option_name: "m" },
                    ],
                  },
                ],
                model: models.map((model, index) => ({
                  model_id: 90 + index,
                  model_sku: `SB-${model.targetId}`,
                  tier_index: [0, index],
                })),
              }
            : { model: [{ model_id: 0 }] },
        ),
      "POST /api/v2/product/init_tier_variation": () => {
        initialized = true;
        return success({});
      },
      "POST /api/v2/product/unlist_item": () => activated(),
    });

    const result = await publishModels(connector, models, groupHooks());

    expect(result.map(({ externalId }) => externalId)).toEqual([`${ITEM_ID}:90`, `${ITEM_ID}:91`]);
  });

  describe("when Shopee shows the variations differently from how they were sent", () => {
    it("confirms our variations when Shopee shows a colour under its own standard name", async () => {
      const { connector } = modelsShownAs(
        ["Rosa claro", "Verde Água"],
        [
          { model_id: 90, model_sku: "SB-first", tier_index: [0] },
          { model_id: 91, model_sku: "SB-second", tier_index: [1] },
        ],
      );

      const result = await publishModels(connector, RENAMED_COLOR_MODELS, groupHooks());

      expect(result.map(({ externalId }) => externalId)).toEqual([
        `${ITEM_ID}:90`,
        `${ITEM_ID}:91`,
      ]);
    });

    it("confirms variations shown without our code when their colours match by name", async () => {
      const { connector } = modelsShownAs(
        ["Rosa Bebê", "Verde Água"],
        [
          { model_id: 90, model_sku: "", tier_index: [0] },
          { model_id: 91, tier_index: [1] },
        ],
      );

      const result = await publishModels(connector, RENAMED_COLOR_MODELS, groupHooks());

      expect(result.map(({ externalId }) => externalId)).toEqual([
        `${ITEM_ID}:90`,
        `${ITEM_ID}:91`,
      ]);
    });

    it("does not confirm a variation Shopee shows with another colour", async () => {
      const { connector, calls } = modelsShownAs(
        ["Rosa Bebê", "Verde Água", "Preto"],
        [
          { model_id: 90, model_sku: "SB-first", tier_index: [0] },
          { model_id: 91, model_sku: "SB-second", tier_index: [2] },
        ],
      );
      const options = groupHooks();

      await expect(publishModels(connector, RENAMED_COLOR_MODELS, options)).rejects.toThrow(
        /ainda não confirmou/,
      );

      expect(options.recordModels).not.toHaveBeenCalled();
      expect(calls.some(({ path }) => path.endsWith("/unlist_item"))).toBe(false);
    });
  });

  it("sends no colour photo when one colour has none, since Shopee refuses a partial set", async () => {
    let initialized = false;
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
      "GET /api/v2/product/get_model_list": () =>
        success(initialized ? { tier_variation: [], model: [] } : { model: [{ model_id: 0 }] }),
      "POST /api/v2/product/init_tier_variation": () => {
        initialized = true;
        return success({});
      },
    });

    await expect(
      publishModels(
        connector,
        [
          { targetId: "first", color: "Pink", size: null, priceCents: 7990, stock: 3 },
          {
            targetId: "second",
            color: "Black",
            size: null,
            priceCents: 7990,
            stock: 3,
            colorImageUrl: PRODUCT.imageUrls[0],
          },
        ],
        {
          ...publishHooks(),
          variationsStarted: false,
          beforeInitVariations: vi.fn<() => Promise<void>>(async () => {}),
          variationsRejected: vi.fn<() => Promise<void>>(async () => {}),
          recordModels: vi.fn<ShopeeModelPublishOptions["recordModels"]>(async () => {}),
        },
      ),
    ).rejects.toThrow(/ainda não confirmou/);

    const sent = calls.find(({ path }) => path.endsWith("/init_tier_variation"))?.json;
    expect(JSON.stringify(sent)).not.toContain("image_id");
    expect(calls.filter(({ path }) => path.endsWith("/upload_image"))).toHaveLength(1);
  });

  describe("when Shopee is still preparing a new grouped listing", () => {
    const COLORS = [
      { targetId: "first", color: "Azul", size: null, priceCents: 10990, stock: 3 },
      { targetId: "second", color: "Rosa", size: null, priceCents: 10990, stock: 2 },
    ];
    const SHOWN_GRID = {
      tier_variation: [{ name: "Cor", option_list: [{ option: "Azul" }, { option: "Rosa" }] }],
      model: COLORS.map(({ targetId }, index) => ({
        model_id: 70 + index,
        model_sku: `SB-${targetId}`,
        tier_index: [index],
      })),
    };
    const NO_GRID = { tier_variation: [], model: [] };
    it("waits until the new item takes edits before sending its colours", async () => {
      const statuses = ["REVIEWING", "REVIEWING", "UNLIST", "UNLIST"];
      let initialized = false;
      const { connector, calls, config } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_item_base_info": () => itemStatus(statuses.shift() ?? "UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(initialized ? SHOWN_GRID : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });

      const result = await publishModels(connector, COLORS, groupHooks());

      expect(result.map(({ externalId }) => externalId)).toEqual([
        `${ITEM_ID}:70`,
        `${ITEM_ID}:71`,
      ]);
      const order = calls.map(({ path }) => path.replace("/api/v2/product/", ""));
      expect(order.slice(order.indexOf("add_item") + 1)).toEqual([
        "get_model_list",
        "get_item_base_info",
        "get_item_base_info",
        "get_item_base_info",
        "init_tier_variation",
        "get_model_list",
        "get_item_base_info",
        "unlist_item",
      ]);
      expect(config.sleep.mock.calls).toEqual([[5_000], [1_000], [2_000]]);
    });

    it("waits five seconds after creating the item before touching its colours", async () => {
      let initialized = false;
      const { connector, calls, config } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () => success(initialized ? SHOWN_GRID : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });
      const requestsBeforeEachWait: Array<[number, number]> = [];
      config.sleep.mockImplementation(async (milliseconds) => {
        requestsBeforeEachWait.push([milliseconds, calls.length]);
      });

      await publishModels(connector, COLORS, groupHooks());

      const creation = calls.findIndex(({ path }) => path.endsWith("/add_item"));
      expect(requestsBeforeEachWait[0]).toEqual([5_000, creation + 1]);
    });

    it("does not wait again for an item an earlier attempt created", async () => {
      let initialized = false;
      const { connector, config } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(initialized ? SHOWN_GRID : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });

      await publishModels(connector, COLORS, groupHooks({ knownItemId: String(ITEM_ID) }));

      expect(config.sleep).not.toHaveBeenCalledWith(5_000);
    });

    it("tries again later, not for good, when Shopee refuses the colours of an unready item", async () => {
      const warn = vi.spyOn(logger, "warn");
      const { connector } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () => success(NO_GRID),
        "POST /api/v2/product/init_tier_variation": itemStatusRefusal,
      });
      const options = groupHooks();

      await expect(publishModels(connector, COLORS, options)).rejects.toMatchObject({
        details: { retryable: true },
      });

      expect(options.variationsRejected).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(
        "shopee.refused",
        expect.objectContaining({ path: "/api/v2/product/init_tier_variation" }),
      );
      warn.mockRestore();
    });

    it("tries again later, not for good, when Shopee refuses to activate an unready item", async () => {
      const { connector } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(SHOWN_GRID),
        "POST /api/v2/product/unlist_item": itemStatusRefusal,
      });

      await expect(
        publishModels(
          connector,
          COLORS,
          groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true }),
        ),
      ).rejects.toMatchObject({ details: { retryable: true } });
    });

    it("sends the colours again after a pause when Shopee says the new item is still being created", async () => {
      const answers = [stillBeingCreated(), stillBeingCreated()];
      let initialized = false;
      const { connector, calls, config } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () => success(initialized ? SHOWN_GRID : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          const answer = answers.shift();
          if (answer !== undefined) {
            return answer;
          }
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });
      const options = groupHooks();

      await publishModels(connector, COLORS, options);

      expect(calls.filter(({ path }) => path.endsWith("/init_tier_variation"))).toHaveLength(3);
      expect(config.sleep.mock.calls).toEqual([[5_000], [5_000], [10_000]]);
      expect(options.recordModels).toHaveBeenCalledOnce();
    });

    it("tries again later, not for good, when Shopee keeps saying the new item is still being created", async () => {
      const { connector } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () => success(NO_GRID),
        "POST /api/v2/product/init_tier_variation": stillBeingCreated,
      });
      const options = groupHooks();

      await expect(publishModels(connector, COLORS, options)).rejects.toMatchObject({
        details: { retryable: true },
      });

      expect(options.variationsRejected).toHaveBeenCalledOnce();
    });

    it("tries again later, not for good, when Shopee refuses to activate every item", async () => {
      const { connector } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(SHOWN_GRID),
        "POST /api/v2/product/unlist_item": () =>
          refusal("product.error_unlist_item_all_failed", "Unlist item all failed."),
      });

      const failure: unknown = await publishModels(
        connector,
        COLORS,
        groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true }),
      ).catch((error: unknown) => error);

      expect(isRetryableError(failure)).toBe(true);
      expect(failure).toHaveProperty(
        "message",
        "A Shopee ainda não ativou o anúncio com variações. O SellBridge tenta de novo sozinho em instantes.",
      );
    });

    it("stops promising a retry once Shopee keeps refusing the activation", async () => {
      const { connector } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(SHOWN_GRID),
        "POST /api/v2/product/unlist_item": () =>
          refusal("product.error_unlist_item_all_failed", "Unlist item all failed."),
      });

      const failure: unknown = await publishModels(
        connector,
        COLORS,
        groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true }),
      ).catch((error: unknown) => error);

      expect(finalFailureMessage(failure, { retriesRanOut: true, fallback: "fallback" })).toBe(
        "A Shopee não deixou ativar este anúncio. Confira seus Créditos de Anúncios na Shopee e clique em Tentar de novo.",
      );
    });

    it("keeps Shopee's own activation reason for support, out of the reseller's text", async () => {
      const { connector } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(SHOWN_GRID),
        "POST /api/v2/product/unlist_item": () =>
          jsonResponse({
            request_id: "req-refused",
            error: "product.error_unlist_item_all_failed",
            message: "Unlist item all failed.",
            response: {
              failure_list: [{ item_id: ITEM_ID, failed_reason: "Item limit reached" }],
            },
          }),
      });

      const failure: unknown = await publishModels(
        connector,
        COLORS,
        groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true }),
      ).catch((error: unknown) => error);

      expect(finalFailureMessage(failure, { retriesRanOut: true, fallback: "fallback" })).toBe(
        "A Shopee não deixou ativar este anúncio. Confira seus Créditos de Anúncios na Shopee e clique em Tentar de novo.",
      );
      expect(marketplaceIssues(failure)).toEqual(["Item limit reached"]);
    });

    it("tries the activation again when Shopee could not do it for now", async () => {
      const { connector } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(SHOWN_GRID),
        "POST /api/v2/product/unlist_item": () =>
          refusal("product.error_unlist_item_failed", "Unlist item failed. please try later."),
      });

      const failure: unknown = await publishModels(
        connector,
        COLORS,
        groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true }),
      ).catch((error: unknown) => error);

      expect(isRetryableError(failure)).toBe(true);
    });

    it("keeps reading the colours Shopee is still confirming instead of giving up at once", async () => {
      const readsAfterInit = [NO_GRID, { ...SHOWN_GRID, model: SHOWN_GRID.model.slice(0, 1) }];
      let initialized = false;
      const { connector } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () =>
          success(initialized ? (readsAfterInit.shift() ?? SHOWN_GRID) : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });
      const options = groupHooks();

      await publishModels(connector, COLORS, options);

      expect(options.recordModels).toHaveBeenCalledOnce();
    });

    it("waits for colours an earlier attempt sent instead of sending them twice", async () => {
      const reads = [NO_GRID, NO_GRID];
      const { connector, calls } = setup({
        "GET /api/v2/product/get_item_base_info": () => itemStatus("UNLIST"),
        "GET /api/v2/product/get_model_list": () => success(reads.shift() ?? SHOWN_GRID),
        "POST /api/v2/product/unlist_item": activated,
      });
      const options = groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true });

      await publishModels(connector, COLORS, options);

      expect(calls.some(({ path }) => path.endsWith("/init_tier_variation"))).toBe(false);
      expect(options.recordModels).toHaveBeenCalledOnce();
    });

    it("sends the colours again when those of an earlier attempt never appeared", async () => {
      let initialized = false;
      const { connector, calls } = setup({
        ...catalogRoutes,
        "GET /api/v2/product/get_model_list": () => success(initialized ? SHOWN_GRID : NO_GRID),
        "POST /api/v2/product/init_tier_variation": () => {
          initialized = true;
          return success({});
        },
        "POST /api/v2/product/unlist_item": activated,
      });
      const options = groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true });

      await publishModels(connector, COLORS, options);

      expect(calls.filter(({ path }) => path.endsWith("/init_tier_variation"))).toHaveLength(1);
      expect(options.recordModels).toHaveBeenCalledOnce();
    });

    it("does not show a listing whose colours Shopee never confirmed", async () => {
      const { connector, calls } = setup({
        "GET /api/v2/product/get_model_list": () =>
          success({ ...SHOWN_GRID, model: SHOWN_GRID.model.slice(0, 1) }),
      });
      const options = groupHooks({ knownItemId: String(ITEM_ID), variationsStarted: true });

      await expect(publishModels(connector, COLORS, options)).rejects.toThrow(
        /ainda não confirmou/,
      );

      expect(calls.some(({ path }) => path.endsWith("/init_tier_variation"))).toBe(false);
      expect(calls.some(({ path }) => path.endsWith("/unlist_item"))).toBe(false);
      expect(options.recordModels).not.toHaveBeenCalled();
    });
  });

  it("uploads a photo and publishes the listing with its required data", async () => {
    const beforeCreate = vi.fn<() => Promise<void>>(async () => undefined);
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });

    const result = await connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: null,
      beforeCreate,
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    expect(result.externalId).toBe(String(ITEM_ID));
    expect(beforeCreate).toHaveBeenCalledOnce();
    const upload = calls.find((call) => call.path.endsWith("/upload_image"));
    expect(upload?.query.has("access_token")).toBe(false);
    expect(upload?.form?.get("scene")).toBe("normal");
    expect(upload?.form?.get("image")).toBeInstanceOf(Blob);
    expect(calls.at(-1)?.json).toMatchObject({
      item_sku: expect.stringMatching(/^SB-[a-f\d]{24}$/),
      item_name: PRODUCT.title,
      weight: 0.65,
      dimension: { package_height: 30, package_width: 12, package_length: 45 },
      original_price: 109.9,
      image: { image_id_list: ["cover-1"] },
      logistic_info: [{ logistic_id: 90001, enabled: true }],
      attribute_list: [{ attribute_id: 30, attribute_value_list: [{ value_id: 15 }] }],
      brand: { brand_id: 50, original_brand_name: "Marca Exemplo" },
      tax_info: { ncm: "42029200" },
      seller_stock: [{ stock: 3 }],
    });
  });

  describe("when Shopee asks whether the product has Bluetooth, Wi-Fi or radio frequency", () => {
    const RADIO_FREQUENCY = {
      attribute_id: 41,
      name: "Contains Bluetooth, Wi-Fi and/or Radio Frequency Technology?",
      multi_lang: [
        {
          language: "pt-br",
          value: "Contém Bluetooth, Wi-fi e/ou Tecnologia de Radio Frequência?",
        },
      ],
      mandatory: true,
      attribute_info: { input_type: 1 },
      attribute_value_list: [
        { value_id: 501, name: "Sim" },
        { value_id: 502, name: "Não" },
      ],
    };
    const routesFor = (
      path: readonly [string, string],
      radioFrequency: typeof RADIO_FREQUENCY = RADIO_FREQUENCY,
    ) => ({
      ...catalogRoutes,
      "GET /api/v2/product/get_category": () =>
        success({
          category_list: [
            {
              category_id: 100_001,
              parent_category_id: 0,
              has_children: true,
              display_category_name: path[0],
            },
            {
              category_id: 100_021,
              parent_category_id: 100_001,
              has_children: false,
              display_category_name: path[1],
            },
          ],
        }),
      "GET /api/v2/product/get_attribute_tree": () =>
        success({ list: [{ category_id: 100_021, attribute_tree: [radioFrequency] }] }),
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });

    it.each([
      ["Roupas Femininas", "Vestidos"],
      ["Calçados Masculinos", "Tênis"],
    ] as const)("answers no for a product in %s", async (top, leaf) => {
      const { connector, calls } = setup(routesFor([top, leaf]));

      await connector.publishProduct(STORE, PRODUCT, publishHooks());

      expect(calls.at(-1)?.json).toMatchObject({
        attribute_list: [{ attribute_id: 41, attribute_value_list: [{ value_id: 502 }] }],
      });
    });

    it("answers no for a product outside clothing and electronics", async () => {
      const { connector, calls } = setup(routesFor(["Casa e Construção", "Luminárias"]));

      await connector.publishProduct(STORE, PRODUCT, publishHooks());

      expect(calls.at(-1)?.json).toMatchObject({
        attribute_list: [{ attribute_id: 41, attribute_value_list: [{ value_id: 502 }] }],
      });
    });

    it("asks the seller to answer for an electronic product", async () => {
      const { connector, calls } = setup(routesFor(["Áudio", "Fones de Ouvido"]));

      await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
        message: expect.stringContaining("Contém Bluetooth, Wi-fi e/ou Tecnologia"),
        details: { retryable: false },
      });
      expect(calls.some(({ path }) => path.endsWith("/add_item"))).toBe(false);
    });

    it("sends the seller's answer for an electronic product", async () => {
      const { connector, calls } = setup(routesFor(["Áudio", "Fones de Ouvido"]));
      const answered = {
        ...PRODUCT,
        shopeeAttributeAnswers: [{ attributeId: 41, valueId: 501, text: null }],
      };

      await connector.publishProduct(STORE, answered, publishHooks());

      expect(calls.at(-1)?.json).toMatchObject({
        attribute_list: [{ attribute_id: 41, attribute_value_list: [{ value_id: 501 }] }],
      });
    });

    it("ignores an answer that is not one of the attribute's options", async () => {
      const { connector } = setup(routesFor(["Áudio", "Fones de Ouvido"]));
      const foreign = {
        ...PRODUCT,
        shopeeAttributeAnswers: [{ attributeId: 41, valueId: 999, text: null }],
      };

      await expect(connector.publishProduct(STORE, foreign, publishHooks())).rejects.toMatchObject({
        message: expect.stringContaining("Completar e publicar"),
      });
    });

    it("lists the question with no answer marked for an electronic product", async () => {
      const { config } = setup(routesFor(["Áudio", "Fones de Ouvido"]));

      const questions = await readShopeeAttributeQuestions(config, STORE, {
        title: PRODUCT.title,
        imageUrls: PRODUCT.imageUrls,
        sheet: {},
        answers: [],
        categoryId: null,
      });

      expect(questions).toEqual([
        {
          attributeId: 41,
          label: "Contém Bluetooth, Wi-fi e/ou Tecnologia de Radio Frequência?",
          kind: "choice",
          options: [
            { valueId: 501, label: "Sim" },
            { valueId: 502, label: "Não" },
          ],
          suggestedValueId: null,
          suggestedText: null,
        },
      ]);
    });

    it("lists the question with no already marked outside electronics", async () => {
      const { config } = setup(routesFor(["Casa e Construção", "Luminárias"]));

      const questions = await readShopeeAttributeQuestions(config, STORE, {
        title: PRODUCT.title,
        imageUrls: PRODUCT.imageUrls,
        sheet: {},
        answers: [],
        categoryId: null,
      });

      expect(questions).toMatchObject([{ attributeId: 41, suggestedValueId: 502 }]);
    });

    it("reads the questions for a product with no photo yet", async () => {
      const { config } = setup(routesFor(["Casa e Construção", "Luminárias"]));

      const questions = await readShopeeAttributeQuestions(config, STORE, {
        title: PRODUCT.title,
        imageUrls: [],
        sheet: {},
        answers: [],
        categoryId: null,
      });

      expect(questions).toMatchObject([{ attributeId: 41, suggestedValueId: 502 }]);
    });

    it("reads the questions of the picked category without asking Shopee for one", async () => {
      const { config, calls } = setup({
        ...routesFor(["Áudio", "Fones de Ouvido"]),
        "GET /api/v2/product/category_recommend": () => success({ category_id: [] }),
      });

      const questions = await readShopeeAttributeQuestions(config, STORE, {
        title: PRODUCT.title,
        imageUrls: PRODUCT.imageUrls,
        sheet: {},
        answers: [],
        categoryId: 100_021,
      });

      expect(questions).toMatchObject([{ attributeId: 41, suggestedValueId: null }]);
      expect(calls.some((call) => call.path.endsWith("/category_recommend"))).toBe(false);
      expect(calls.some((call) => call.path.endsWith("/upload_image"))).toBe(false);
    });

    it("still asks the seller to answer when Shopee lists no option meaning no", async () => {
      const onlyYes = {
        ...RADIO_FREQUENCY,
        attribute_value_list: [{ value_id: 501, name: "Sim" }],
      };
      const { connector } = setup(routesFor(["Roupas Femininas", "Vestidos"], onlyYes));

      await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
        message: expect.stringContaining("Contém Bluetooth, Wi-fi e/ou Tecnologia"),
      });
    });
  });

  it.each([
    { cest: null, sent: "00" },
    { cest: "2802100", sent: "2802100" },
  ])("sends the CEST $sent when the product's CEST is $cest", async ({ cest, sent }) => {
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });

    await connector.publishProduct(
      STORE,
      { ...PRODUCT, productFiscal: { ...PRODUCT.productFiscal, cest } },
      {
        creationStartedAt: null,
        beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
        creationRejected: vi.fn<() => Promise<void>>(),
        creationAbsent: vi.fn<() => Promise<void>>(),
      },
    );

    expect(calls.at(-1)?.json).toMatchObject({ tax_info: { ncm: "42029200", cest: sent } });
  });

  it("converts a webp photo to JPEG before uploading it to Shopee", async () => {
    const webp = await sharp({
      create: { width: 8, height: 8, channels: 4, background: "rgba(0, 90, 200, 0.5)" },
    })
      .webp()
      .toBuffer();
    const { connector, calls, config } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });
    config.downloadImage.mockResolvedValue({
      status: 200,
      contentType: "image/webp",
      bytes: new Uint8Array(webp),
    });

    await connector.publishProduct(STORE, PRODUCT, publishHooks());

    const image = calls.find((call) => call.path.endsWith("/upload_image"))?.form?.get("image");
    expect(image).toBeInstanceOf(File);
    if (!(image instanceof File)) {
      return;
    }
    expect(image.type).toBe("image/jpeg");
    expect(image.name).toBe("photo.jpg");
    const metadata = await sharp(new Uint8Array(await image.arrayBuffer())).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBe(8);
  });

  it.each([
    { contentType: "image/png", fileName: "photo.png", bytes: [137, 80, 78, 71] },
    {
      contentType: "image/jpeg; charset=binary",
      fileName: "photo.jpg",
      bytes: [255, 216, 255, 224],
    },
  ])("uploads a $contentType photo unchanged", async ({ contentType, fileName, bytes }) => {
    const { connector, calls, config } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });
    config.downloadImage.mockResolvedValue({
      status: 200,
      contentType,
      bytes: new Uint8Array(bytes),
    });

    await connector.publishProduct(STORE, PRODUCT, publishHooks());

    const image = calls.find((call) => call.path.endsWith("/upload_image"))?.form?.get("image");
    expect(image).toBeInstanceOf(File);
    if (!(image instanceof File)) {
      return;
    }
    expect(image.name).toBe(fileName);
    expect(image.type).toBe(contentType.split(";")[0]);
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual(bytes);
  });

  it("blames the photo's site, not the link, when it asks to wait", async () => {
    const { connector, config } = setup(catalogRoutes);
    config.downloadImage.mockResolvedValue({
      status: 429,
      contentType: "text/html",
      bytes: new Uint8Array([1]),
    });

    const publishing = connector.publishProduct(STORE, PRODUCT, publishHooks());

    await expect(publishing).rejects.toMatchObject({
      message: expect.stringContaining("o site onde ela fica não respondeu"),
      details: { retryable: true },
    });
    await expect(publishing).rejects.not.toMatchObject({
      message: expect.stringContaining("Use um link HTTPS"),
    });
  });

  it("refuses a damaged webp photo without retrying", async () => {
    const { connector, config } = setup(catalogRoutes);
    config.downloadImage.mockResolvedValue({
      status: 200,
      contentType: "image/webp",
      bytes: new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]),
    });

    await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
      message: expect.stringContaining("Não foi possível baixar a foto 1"),
      details: { retryable: false },
    });
  });

  it("refuses a webp photo above the pixel limit without decoding it", async () => {
    const webp = await sharp({
      create: { width: 6000, height: 5000, channels: 3, background: "#ffffff" },
    })
      // Fastest encoder effort: the default spends seconds of CPU on a 30-megapixel fixture.
      .webp({ quality: 10, effort: 0 })
      .toBuffer();
    const { connector, calls, config } = setup(catalogRoutes);
    config.downloadImage.mockResolvedValue({
      status: 200,
      contentType: "image/webp",
      bytes: new Uint8Array(webp),
    });

    await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
      message: expect.stringContaining("Não foi possível baixar a foto 1"),
      details: { retryable: false },
    });
    expect(calls.some((call) => call.path.endsWith("/upload_image"))).toBe(false);
  });

  it("refuses non-webp content served as image/webp", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';
    const { connector, calls, config } = setup(catalogRoutes);
    config.downloadImage.mockResolvedValue({
      status: 200,
      contentType: "image/webp",
      bytes: new TextEncoder().encode(svg),
    });

    await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
      message: expect.stringContaining("Não foi possível baixar a foto 1"),
      details: { retryable: false },
    });
    expect(calls.some((call) => call.path.endsWith("/upload_image"))).toBe(false);
  });

  it("logs which photo guard fired, with the host but without the link query", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { connector, config } = setup(catalogRoutes);
    config.downloadImage.mockRejectedValue(new Error("socket hang up"));

    const publishing = connector.publishProduct(
      STORE,
      { ...PRODUCT, imageUrls: ["https://photos.example.com/a.jpg?token=secret"] },
      publishHooks(),
    );

    await expect(publishing).rejects.toThrow(/foto 1/);
    expect(warn).toHaveBeenCalledWith("shopee.image_download_failed", {
      position: 1,
      host: "photos.example.com",
      reason: "network",
      errorName: "Error",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
    warn.mockRestore();
  });

  it("publishes under the first recommended category that has no subcategories", async () => {
    const { connector, calls } = setup({
      ...catalogRoutes,
      "GET /api/v2/product/category_recommend": () => success({ category_id: [100_001, 100_021] }),
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });

    await connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: null,
      beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    const tree = calls.find((call) => call.path.endsWith("/get_category"));
    expect(tree?.query.get("language")).toBe("pt-br");
    expect(calls.at(-1)?.json).toMatchObject({ category_id: 100_021 });
  });

  it("asks for a specific title when Shopee recommends only general categories", async () => {
    const { connector, calls } = setup({
      ...catalogRoutes,
      "GET /api/v2/product/category_recommend": () => success({ category_id: [100_001] }),
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    });

    const publishing = connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: null,
      beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    await expect(publishing).rejects.toMatchObject({
      message: expect.stringContaining("A Shopee só sugeriu categorias gerais"),
      details: expect.objectContaining({ fixedBy: "title", retryable: false }),
    });
    expect(calls.some((call) => call.path.endsWith("/add_item"))).toBe(false);
  });

  describe("when the reseller picked the category", () => {
    const noSuggestion = {
      ...catalogRoutes,
      "GET /api/v2/product/category_recommend": () => success({ category_id: [] }),
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    };

    it("publishes in the picked category, which Shopee could not suggest", async () => {
      const { connector, calls } = setup(noSuggestion);

      await connector.publishProduct(
        STORE,
        { ...PRODUCT, shopeeCategoryId: 100_021 },
        publishHooks(),
      );

      expect(calls.some((call) => call.path.endsWith("/category_recommend"))).toBe(false);
      expect(calls.at(-1)?.json).toMatchObject({ category_id: 100_021 });
    });

    it("still sends what the picked category requires", async () => {
      const { connector, calls } = setup(noSuggestion);

      await connector.publishProduct(
        STORE,
        { ...PRODUCT, shopeeCategoryId: 100_021 },
        publishHooks(),
      );

      const tree = calls.find((call) => call.path.endsWith("/get_attribute_tree"));
      expect(tree?.query.get("category_id_list")).toBe("100021");
    });

    it("asks for the pick when there is none and Shopee suggests nothing", async () => {
      const { connector, calls } = setup(noSuggestion);

      await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
        message: expect.stringContaining("Escolher categoria"),
        details: { retryable: false },
      });
      expect(calls.some((call) => call.path.endsWith("/add_item"))).toBe(false);
    });
  });

  describe("when Shopee suggests only a general category", () => {
    const bagRoutes = {
      ...catalogRoutes,
      "GET /api/v2/product/category_recommend": () => success({ category_id: [100_001] }),
      "GET /api/v2/product/get_category": () =>
        success({
          category_list: [
            {
              category_id: 100_001,
              parent_category_id: 0,
              has_children: true,
              display_category_name: "Bolsas Femininas",
            },
            {
              category_id: 100_021,
              parent_category_id: 100_001,
              has_children: false,
              display_category_name: "Bolsas de Ombro",
            },
            {
              category_id: 100_022,
              parent_category_id: 100_001,
              has_children: false,
              display_category_name: "Bolsas Transversais",
            },
          ],
        }),
      "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    };

    it("publishes under the subcategory the title names", async () => {
      const { connector, calls } = setup(bagRoutes);

      await connector.publishProduct(
        STORE,
        { ...PRODUCT, title: "Bolsa feminina baguete pequena de ombro rosa" },
        {
          creationStartedAt: null,
          beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
          creationRejected: vi.fn<() => Promise<void>>(),
          creationAbsent: vi.fn<() => Promise<void>>(),
        },
      );

      expect(calls.at(-1)?.json).toMatchObject({ category_id: 100_021 });
    });

    it("names the subcategories to write when the title fits more than one", async () => {
      const { connector, calls } = setup(bagRoutes);

      const publishing = connector.publishProduct(
        STORE,
        { ...PRODUCT, title: "BOLSA BAGUETE - ROSÊ" },
        {
          creationStartedAt: null,
          beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
          creationRejected: vi.fn<() => Promise<void>>(),
          creationAbsent: vi.fn<() => Promise<void>>(),
        },
      );

      await expect(publishing).rejects.toMatchObject({
        message: expect.stringContaining("(Bolsas de Ombro, Bolsas Transversais)"),
        details: { retryable: false },
      });
      expect(calls.some((call) => call.path.endsWith("/add_item"))).toBe(false);
    });
  });

  it("retries when Shopee omits a recommended category from the tree and no leaf is confirmed", async () => {
    const { connector, calls } = setup({
      ...catalogRoutes,
      "GET /api/v2/product/category_recommend": () => success({ category_id: [100_001, 100_099] }),
    });

    const publishing = connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: null,
      beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    await expect(publishing).rejects.toMatchObject({
      message: expect.stringContaining("confirmar a categoria"),
      details: { retryable: true },
    });
    expect(calls.some((call) => call.path.endsWith("/add_item"))).toBe(false);
  });

  it("asks for the product's CEST when Shopee refuses the listing for it", async () => {
    const { connector } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () =>
        refusal("product.error_busi", "Please upload the corresponding CEST of NCM"),
    });

    const publishing = connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: null,
      beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    await expect(publishing).rejects.toThrow("Falta o CEST no cadastro do fornecedor.");
  });

  it("recovers a previously created item without creating a duplicate", async () => {
    const beforeCreate = vi.fn<() => Promise<void>>(async () => undefined);
    const { connector, calls } = setup({
      "GET /api/v2/product/search_item": () => success({ item_id_list: [ITEM_ID], total_count: 1 }),
    });

    const result = await connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: NOW,
      beforeCreate,
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    expect(result).toMatchObject({ externalId: String(ITEM_ID), recovered: true });
    expect(beforeCreate).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query.get("item_sku")).toMatch(/^SB-[a-f\d]{24}$/);
  });

  it("searches every status of the earlier item as repeated parameters, as Shopee asks", async () => {
    const { connector, calls } = setup({
      "GET /api/v2/product/search_item": () => success({ item_id_list: [ITEM_ID], total_count: 1 }),
    });

    await connector.publishProduct(STORE, PRODUCT, {
      creationStartedAt: NOW,
      beforeCreate: vi.fn<() => Promise<void>>(async () => undefined),
      creationRejected: vi.fn<() => Promise<void>>(),
      creationAbsent: vi.fn<() => Promise<void>>(),
    });

    expect(calls[0]?.query.getAll("item_status")).toEqual([
      "NORMAL",
      "UNLIST",
      "REVIEWING",
      "BANNED",
    ]);
  });

  it("keeps a retry going with a plain message when Shopee refuses the search for the earlier item", async () => {
    const beforeCreate = vi.fn<() => Promise<void>>(async () => undefined);
    const { connector } = setup({
      "GET /api/v2/product/search_item": () => itemStatusRefusal(),
    });

    const failure: unknown = await connector
      .publishProduct(STORE, PRODUCT, {
        creationStartedAt: NOW,
        beforeCreate,
        creationRejected: vi.fn<() => Promise<void>>(),
        creationAbsent: vi.fn<() => Promise<void>>(),
      })
      .catch((error: unknown) => error);

    expect(isRetryableError(failure)).toBe(true);
    expect(failure).toHaveProperty(
      "message",
      "A Shopee não deixou conferir o anúncio da tentativa anterior. O SellBridge tenta de novo sozinho em instantes.",
    );
    expect(beforeCreate).not.toHaveBeenCalled();
  });

  it("blocks photo requests to private addresses before creation", async () => {
    const { connector, config, calls } = setup(catalogRoutes);

    await expect(
      connector.publishProduct(STORE, {
        ...PRODUCT,
        imageUrls: ["https://127.0.0.1/hidden.png"],
      }),
    ).rejects.toThrow(/foto 1/);

    expect(config.downloadImage).not.toHaveBeenCalled();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("sends zero stock and a new price using the non-variation model ID", async () => {
    const { connector, calls } = setup({
      "POST /api/v2/product/update_stock": successfulUpdate,
      "POST /api/v2/product/update_price": successfulUpdate,
    });

    await connector.updateStockPrice(STORE, {
      externalId: String(ITEM_ID),
      priceCents: 7_590,
      stock: 0,
    });

    expect(calls.map((call) => call.json)).toEqual([
      { item_id: ITEM_ID, stock_list: [{ model_id: 0, seller_stock: [{ stock: 0 }] }] },
      { item_id: ITEM_ID, price_list: [{ model_id: 0, original_price: 75.9 }] },
    ]);
  });

  it("accepts a price confirmation without model_id for an item without variations", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_price": () =>
        success({ failure_list: [], success_list: [{ original_price: 75.9 }] }),
    });

    const update = connector.updateStockPrice(STORE, {
      externalId: String(ITEM_ID),
      priceCents: 7_590,
    });

    await expect(update).resolves.toBeUndefined();
  });

  it("fails a sync when Shopee confirms nothing inside an HTTP 200", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_price": () => success({ failure_list: [], success_list: [] }),
    });

    const update = connector.updateStockPrice(STORE, {
      externalId: String(ITEM_ID),
      priceCents: 7_590,
    });

    await expect(update).rejects.toThrow(/não confirmou a atualização de preço/);
  });

  it("fails a sync when Shopee rejects the model inside an HTTP 200", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        success({
          failure_list: [{ model_id: 0, failed_reason: "Reserved stock" }],
          success_list: [],
        }),
    });

    await expect(
      connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 0 }),
    ).rejects.toThrow(/não confirmou a atualização de estoque/);
  });

  it("tells the reseller to publish again when Shopee holds the item's stock by variation", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        success({
          failure_list: [
            {
              model_id: 0,
              failed_reason:
                "model_id is mandatory if item is under model level, please input the model_id of the models that need to be update",
            },
          ],
          success_list: [],
        }),
    });

    const update = connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 5 });

    await expect(update).rejects.toThrow(
      "A Shopee não aceita mais a atualização de estoque deste anúncio. Para voltar a atualizar, remova esta publicação e publique o produto de novo.",
    );
  });

  it.each([
    [String(ITEM_ID), "item is not under model level"],
    [`${ITEM_ID}:123`, "model_id is mandatory if item is under model level"],
  ])(
    "keeps the generic stock refusal when republishing is not indicated (%s)",
    async (externalId, failedReason) => {
      const { connector } = setup({
        "POST /api/v2/product/update_stock": () =>
          success({ failure_list: [{ failed_reason: failedReason }], success_list: [] }),
      });

      await expect(connector.updateStockPrice(STORE, { externalId, stock: 5 })).rejects.toThrow(
        "A Shopee não confirmou a atualização de estoque. Confira o anúncio na Central do Vendedor.",
      );
    },
  );

  it.each(["shop_no_linked", "common.shop_no_linked"])(
    "asks for reconnection when Shopee answers %s, as the app and the shop are no longer linked",
    async (errorName) => {
      const { connector } = setup({
        "POST /api/v2/product/update_stock": () =>
          refusal(errorName, "Partner and shop has no linked."),
      });

      const failure: unknown = await connector
        .updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 })
        .catch((error: unknown) => error);

      expect(isMarketplaceAuthError(failure)).toBe(true);
      expect(failure).toHaveProperty(
        "message",
        "A loja perdeu a conexão com o SellBridge. Conecte a loja de novo em Lojas.",
      );
    },
  );

  it("accepts a successful update whose error and message come as null", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        jsonResponse({
          request_id: "req-1",
          error: null,
          message: null,
          response: { failure_list: [], success_list: [{ model_id: 0 }] },
        }),
    });

    const update = connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 });

    await expect(update).resolves.toBeUndefined();
  });

  it("reads a refusal whose message is longer than the envelope limit", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        refusal("product.error_param", `Wrong parameters, detail: ${"x".repeat(3000)}`),
    });

    const failure: unknown = await connector
      .updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 })
      .catch((error: unknown) => error);

    expect(hasMarketplaceCause(failure, "error_param")).toBe(true);
    expect(failure).not.toHaveProperty("message", "Resposta inesperada da Shopee");
  });

  it("never sends add_item again by itself after a Shopee-side failure, as it could create a second item", async () => {
    const { config, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () =>
        refusal("error_server", "Something wrong. Please try later.", 503),
    });
    const connector = createShopeeConnector({
      ...config,
      retry: { retries: 2, sleep: async () => {} },
    });
    const hooks = publishHooks();

    const failure: unknown = await connector
      .publishProduct(STORE, PRODUCT, hooks)
      .catch((error: unknown) => error);

    expect(calls.filter(({ path }) => path.endsWith("/add_item"))).toHaveLength(1);
    expect(isRetryableError(failure)).toBe(false);
    expect(hooks.creationRejected).not.toHaveBeenCalled();
  });

  describe("when Shopee names an error with its module in front", () => {
    it.each([200, 500])(
      "looks for the earlier item instead of creating a second one after an unclear add_item answer (HTTP %i)",
      async (status) => {
        let creationStartedAt: Date | null = null;
        const { connector, calls } = setup({
          ...catalogRoutes,
          "POST /api/v2/product/add_item": () =>
            refusal("product.error_server", "Something wrong. Please try later.", status),
          "GET /api/v2/product/search_item": () =>
            success({ item_id_list: [ITEM_ID], total_count: 1 }),
        });
        const clearCreationMark = async () => {
          creationStartedAt = null;
        };
        const workerHooks = () => ({
          creationStartedAt,
          beforeCreate: async () => {
            creationStartedAt = NOW;
          },
          creationRejected: clearCreationMark,
          creationAbsent: clearCreationMark,
        });

        await expect(connector.publishProduct(STORE, PRODUCT, workerHooks())).rejects.toMatchObject(
          { details: { retryable: false } },
        );
        const retried = await connector.publishProduct(STORE, PRODUCT, workerHooks());

        expect(retried).toMatchObject({ externalId: String(ITEM_ID), recovered: true });
        expect(calls.filter(({ path }) => path.endsWith("/add_item"))).toHaveLength(1);
      },
    );

    it("keeps the name as Shopee sent it and the one without the module as causes", async () => {
      const { connector } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () =>
          refusal("product.error_server", "Something wrong. Please try later."),
      });

      const failure: unknown = await connector
        .publishProduct(STORE, PRODUCT, publishHooks())
        .catch((error: unknown) => error);

      expect(hasMarketplaceCause(failure, "product.error_server")).toBe(true);
      expect(hasMarketplaceCause(failure, "error_server")).toBe(true);
    });

    it("asks again later when a read is answered with a Shopee-side failure", async () => {
      const { connector } = setup({
        "GET /api/v2/product/search_item": () =>
          refusal(
            "product.error_inner",
            "Our system is taking some time to respond, please try later.",
          ),
      });

      const failure: unknown = await connector
        .publishProduct(STORE, PRODUCT, { ...publishHooks(), creationStartedAt: NOW })
        .catch((error: unknown) => error);

      expect(isRetryableError(failure)).toBe(true);
    });

    it("asks again later, in the reseller's words, when Shopee reports the rate limit", async () => {
      const { connector } = setup({
        "POST /api/v2/product/update_stock": () =>
          refusal("common.error_rate_limit", "Too many requests. You have reached the rate limit."),
      });

      const failure: unknown = await connector
        .updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 })
        .catch((error: unknown) => error);

      expect(isRetryableError(failure)).toBe(true);
      expect(failure).toHaveProperty(
        "message",
        "A Shopee pediu para esperar um pouco. Tentaremos de novo em alguns minutos.",
      );
    });

    it("keeps the variations marked as sent after an unclear init_tier_variation answer", async () => {
      const { connector } = setup({
        ...catalogRoutes,
        "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
        "GET /api/v2/product/get_model_list": () => success({ tier_variation: [], model: [] }),
        "POST /api/v2/product/init_tier_variation": () =>
          refusal("product.error_network", "Inner http call failed"),
      });
      const options = groupHooks();
      const colors = [
        { targetId: "first", color: "Azul", size: null, priceCents: 10990, stock: 3 },
        { targetId: "second", color: "Rosa", size: null, priceCents: 10990, stock: 2 },
      ];

      await expect(publishModels(connector, colors, options)).rejects.toMatchObject({
        details: { retryable: false },
      });

      expect(options.variationsRejected).not.toHaveBeenCalled();
    });
  });
});

const RAW_ORDER = {
  order_sn: SERIAL,
  currency: "BRL",
  order_status: "READY_TO_SHIP",
  create_time: Math.floor(NOW.getTime() / 1_000) - 3_600,
  total_amount: 100.98,
  recipient_address: {
    name: "Maria Silva",
    full_address: "Rua Exemplo, 12, Vila Nova, Belo Horizonte",
    district: "Vila Nova",
    city: "Belo Horizonte",
    state: "Minas Gerais",
    zipcode: "30100-001",
  },
  item_list: [
    {
      item_id: ITEM_ID,
      item_name: "Mochila",
      model_id: 0,
      model_quantity_purchased: 2,
      model_original_price: 54.95,
      model_discounted_price: 50.49,
    },
  ],
};

describe("Shopee order intake", () => {
  it("paginates orders, deduplicates serials and maps the shop's paid sale", async () => {
    const { connector, calls } = setup({
      "GET /api/v2/order/get_order_list": ({ query }) =>
        success({
          order_list: [{ order_sn: SERIAL }],
          more: query.get("cursor") === "",
          next_cursor: "next",
        }),
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [RAW_ORDER] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          {
            escrow_detail: {
              order_sn: SERIAL,
              order_income: { commission_fee: 5, service_fee: 1.45 },
            },
          },
        ]),
    });

    const page = await connector.listOrders(STORE, new Date(NOW.getTime() - 7_200_000));

    expect(page.resumeFrom).toBeNull();
    expect(page.orders).toHaveLength(1);
    expect(page.orders[0]).toMatchObject({
      externalOrderId: SERIAL,
      status: "paid",
      totalCents: 10_098,
      marketplaceFeeCents: 645,
      shippingAddress: { street: "Rua Exemplo", number: "12", state: "MG" },
      items: [{ externalListingId: String(ITEM_ID), quantity: 2, unitPriceCents: 5_049 }],
    });
    expect(
      calls.find((call) => call.path.endsWith("/get_order_detail"))?.query.get("order_sn_list"),
    ).toBe(SERIAL);
    expect(calls[0]?.query.get("time_range_field")).toBe("create_time");
  });

  it.each([
    ["missing", undefined],
    ["masked", "M****a"],
    ["blank", " "],
  ])("keeps the buyer's address when Shopee sends the name %s", async (_case, name) => {
    const masked = { ...RAW_ORDER, recipient_address: { ...RAW_ORDER.recipient_address, name } };
    const { connector } = setup({
      "GET /api/v2/order/get_order_list": () =>
        success({ order_list: [{ order_sn: SERIAL }], more: false }),
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [masked] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () => success([]),
    });

    const page = await connector.listOrders(STORE, new Date(NOW.getTime() - 7_200_000));

    expect(page.orders[0]?.buyerName).toBeNull();
    expect(page.orders[0]?.shippingAddress).toMatchObject({
      recipient: "Comprador Shopee",
      street: "Rua Exemplo",
      postalCode: "30100-001",
    });
  });

  it("keeps every order's fee when Shopee credits a negative adjustment in the batch", async () => {
    const OTHER = "261126E81SYYKF";
    const { connector } = setup({
      "GET /api/v2/order/get_order_list": () =>
        success({ order_list: [{ order_sn: SERIAL }, { order_sn: OTHER }], more: false }),
      "GET /api/v2/order/get_order_detail": () =>
        success({ order_list: [RAW_ORDER, { ...RAW_ORDER, order_sn: OTHER }] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          {
            escrow_detail: {
              order_sn: SERIAL,
              order_income: { commission_fee: 5, service_fee: -1.5 },
            },
          },
          { escrow_detail: { order_sn: OTHER, order_income: { commission_fee: 7.25 } } },
        ]),
    });

    const page = await connector.listOrders(STORE, new Date(NOW.getTime() - 7_200_000));

    expect(
      Object.fromEntries(
        page.orders.map((order) => [order.externalOrderId, order.marketplaceFeeCents]),
      ),
    ).toEqual({ [SERIAL]: 350, [OTHER]: 725 });
  });

  it("keeps the readable fees when one escrow row is malformed", async () => {
    const OTHER = "261126E81SYYKF";
    const { connector } = setup({
      "GET /api/v2/order/get_order_list": () =>
        success({ order_list: [{ order_sn: SERIAL }, { order_sn: OTHER }], more: false }),
      "GET /api/v2/order/get_order_detail": () =>
        success({ order_list: [RAW_ORDER, { ...RAW_ORDER, order_sn: OTHER }] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          { escrow_detail: { order_sn: SERIAL, order_income: { commission_fee: "5,00" } } },
          { escrow_detail: { order_sn: OTHER, order_income: { commission_fee: 7.25 } } },
        ]),
    });

    const page = await connector.listOrders(STORE, new Date(NOW.getTime() - 7_200_000));

    expect(
      Object.fromEntries(
        page.orders.map((order) => [order.externalOrderId, order.marketplaceFeeCents]),
      ),
    ).toEqual({ [SERIAL]: undefined, [OTHER]: 725 });
  });

  it("tells the affiliates' commission apart inside the sale's fee", async () => {
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [RAW_ORDER] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          {
            escrow_detail: {
              order_sn: SERIAL,
              order_income: { commission_fee: 5, order_ams_commission_fee: 3.1 },
            },
          },
        ]),
    });

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(order).toMatchObject({ marketplaceFeeCents: 810, affiliateFeeCents: 310 });
  });

  it("values the sale by its items, without the shipping the buyer paid", async () => {
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () =>
        success({ order_list: [{ ...RAW_ORDER, total_amount: 120.98 }] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () => success([]),
    });

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(order.totalCents).toBe(10_098);
  });

  it("values a bundle deal by what the buyer paid for the items, never at zero", async () => {
    const bundle = {
      ...RAW_ORDER,
      item_list: [{ ...RAW_ORDER.item_list[0], model_discounted_price: 0 }],
    };
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [bundle] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          {
            escrow_detail: {
              order_sn: SERIAL,
              order_income: { commission_fee: 5, cost_of_goods_sold: 95 },
            },
          },
        ]),
    });

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(order).toMatchObject({
      totalCents: 9_500,
      marketplaceFeeCents: 500,
      items: [{ unitPriceCents: 5_495 }],
    });
  });

  it("refuses an order above the stored limit instead of cutting its value", async () => {
    const huge = {
      ...RAW_ORDER,
      item_list: [
        {
          ...RAW_ORDER.item_list[0],
          model_quantity_purchased: 1_000,
          model_discounted_price: 21_474_836,
        },
      ],
    };
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [huge] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () => success([]),
    });

    await expect(connector.fetchOrder(STORE, SERIAL)).rejects.toThrow(/acima do valor/);
  });

  it("refuses fees whose sum is above the stored limit instead of failing the save", async () => {
    const top = 21_474_836;
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [RAW_ORDER] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () =>
        success([
          {
            escrow_detail: {
              order_sn: SERIAL,
              order_income: { commission_fee: top, service_fee: top },
            },
          },
        ]),
    });

    await expect(connector.fetchOrder(STORE, SERIAL)).rejects.toThrow(/tarifa acima do valor/);
  });

  it("lists changes to orders placed before the reconciliation window", async () => {
    const since = new Date(NOW.getTime() - 60_000);
    const { connector, calls } = setup({
      "GET /api/v2/order/get_order_list": () => success({ order_list: [RAW_ORDER], more: false }),
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [RAW_ORDER] }),
      "POST /api/v2/payment/get_escrow_detail_batch": () => success([]),
    });

    const page = await connector.listUpdatedOrders?.(STORE, since);

    expect(calls[0]?.query.get("time_range_field")).toBe("update_time");
    expect(page?.orders).toMatchObject([{ externalOrderId: SERIAL, status: "paid" }]);
    expect(page?.orders[0]?.orderedAt.getTime()).toBeLessThan(since.getTime());
  });

  it("resumes an order list after a full batch without dropping the later orders", async () => {
    const firstSecond = RAW_ORDER.create_time;
    const laterSecond = firstSecond + 1;
    const rows = new Map(
      Array.from({ length: 1_001 }, (_, index) => {
        const serial = `TEST${index}`;
        const created = index === 1_000 ? laterSecond : firstSecond;
        return [
          serial,
          { ...RAW_ORDER, order_sn: serial, create_time: created, order_status: "UNPAID" },
        ];
      }),
    );
    const { connector } = setup({
      "GET /api/v2/order/get_order_list": ({ query }) => {
        const offset = Number(query.get("cursor"));
        const start = Number(query.get("time_from"));
        const end = Number(query.get("time_to"));
        const eligible = [...rows.values()].filter(
          (row) => row.create_time >= start && row.create_time <= end,
        );
        const next = offset + 100;
        return success({
          order_list: eligible.slice(offset, next),
          more: next < eligible.length,
          next_cursor: String(next),
        });
      },
      "GET /api/v2/order/get_order_detail": ({ query }) =>
        success({
          order_list: query
            .get("order_sn_list")
            ?.split(",")
            .map((id) => rows.get(id)),
        }),
    });

    const first = await connector.listOrders(STORE, new Date(firstSecond * 1_000));

    expect(first.orders).toHaveLength(1_000);
    expect(first.resumeFrom?.getTime()).toBe(laterSecond * 1_000);

    const rest = await connector.listOrders(STORE, new Date(laterSecond * 1_000));
    expect(rest.orders.map((order) => order.externalOrderId)).toEqual(["TEST1000"]);
    expect(rest.resumeFrom).toBeNull();
  });

  it.each(["IN_CANCEL", "TO_RETURN"])("preserves the stored state during %s", async (status) => {
    const order = { ...RAW_ORDER, order_status: status };
    const { connector, calls } = setup({
      "GET /api/v2/order/get_order_list": () => success({ order_list: [order], more: false }),
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [order] }),
    });

    const page = await connector.listOrders(STORE, new Date(NOW.getTime() - 7_200_000));

    expect(page.orders).toEqual([]);
    expect(page.returnsUnderReview).toEqual(status === "TO_RETURN" ? [SERIAL] : []);
    expect(page.cancelRequests).toEqual(status === "IN_CANCEL" ? [SERIAL] : []);
    await expect(connector.fetchOrder(STORE, SERIAL)).rejects.toMatchObject({
      details: expect.objectContaining({ retryable: true }),
    });
    expect(calls.some((call) => call.path.includes("/payment/"))).toBe(false);
  });

  it("rejects unknown order statuses instead of treating them as unpaid", async () => {
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () =>
        success({ order_list: [{ ...RAW_ORDER, order_status: "NEW_SHOPEE_STATUS" }] }),
    });

    await expect(connector.fetchOrder(STORE, SERIAL)).rejects.toThrow(
      /status de pedido desconhecido/,
    );
  });

  it("rejects an unrelated order returned for a signed notice", async () => {
    const { connector } = setup({
      "GET /api/v2/order/get_order_detail": () => success({ order_list: [RAW_ORDER] }),
    });

    await expect(connector.fetchOrder(STORE, "OTHER123")).rejects.toThrow(/pedido solicitado/);
  });

  it("verifies the exact callback URL and raw body, then reads the stored order reference", async () => {
    const { connector } = setup();
    const rawBody = JSON.stringify({
      code: 3,
      shop_id: Number(STORE.externalShopId),
      timestamp: 1_790_000_000,
      data: { ordersn: SERIAL, status: "READY_TO_SHIP", update_time: 1_790_000_000 },
    });
    const sign = createHmac("sha256", PARTNER_KEY).update(`${CALLBACK}|${rawBody}`).digest("hex");
    const headers = new Headers({ authorization: sign });

    const result = await connector.verifyWebhook({ headers, rawBody });

    expect(result.valid).toBe(true);
    const event = result.valid ? result.event : null;
    expect(connector.parseStoredOrderEvent(event?.topic ?? "", event?.payload)).toEqual({
      kind: "order",
      externalShopId: STORE.externalShopId,
      resource: SERIAL,
    });
    expect((await connector.verifyWebhook({ headers, rawBody: rawBody + " " })).valid).toBe(false);
  });
});

function signed(rawBody: string) {
  const sign = createHmac("sha256", PARTNER_KEY).update(`${CALLBACK}|${rawBody}`).digest("hex");
  return { headers: new Headers({ authorization: sign }), rawBody };
}

describe("Shopee push acknowledgement", () => {
  it("acknowledges and ignores a signed order push in an unexpected shape", async () => {
    const { connector } = setup();
    const request = signed(JSON.stringify({ code: 3, shop_id: 1, data: { status: "SHIPPED" } }));

    const result = await connector.verifyWebhook(request);

    expect(result).toMatchObject({ valid: true, event: { topic: "other", resource: null } });
  });

  it("acknowledges and ignores a signed push whose body is not JSON", async () => {
    const { connector } = setup();

    const result = await connector.verifyWebhook(signed("not json"));

    expect(result).toMatchObject({ valid: true, event: { topic: "other" } });
  });

  it("still refuses an unexpected push without Shopee's signature", async () => {
    const { connector } = setup();
    const request = signed(JSON.stringify({ code: 3 }));

    const result = await connector.verifyWebhook({ ...request, rawBody: "{}" });

    expect(result.valid).toBe(false);
  });

  it("says a push was signed over another callback URL, so the console address can be checked", async () => {
    const { connector } = setup();
    const rawBody = JSON.stringify({ code: 3 });
    const sign = createHmac("sha256", PARTNER_KEY).update(`${CALLBACK}/|${rawBody}`).digest("hex");

    const result = await connector.verifyWebhook({
      headers: new Headers({ authorization: sign }),
      rawBody,
    });

    expect(result).toMatchObject({
      valid: false,
      reason: "Assinatura da Shopee não confere com o endereço ou a chave de avisos configurados",
    });
  });

  it("says a push came without Shopee's signature", async () => {
    const { connector } = setup();

    const result = await connector.verifyWebhook({ headers: new Headers(), rawBody: "{}" });

    expect(result).toMatchObject({ valid: false, reason: "Aviso da Shopee sem assinatura" });
  });

  // Regression (04/12/2026): Shopee signs live pushes with the console's Live Push Partner Key,
  // so a push checked only against the API partner key was always refused.
  it("accepts a push signed with the live push partner key", async () => {
    const { config } = setup();
    const connector = createShopeeConnector({ ...config, pushPartnerKey: "live-push-key" });
    const rawBody = JSON.stringify({ code: 4, shop_id: 1 });
    const sign = createHmac("sha256", "live-push-key")
      .update(`${CALLBACK}|${rawBody}`)
      .digest("hex");

    const result = await connector.verifyWebhook({
      headers: new Headers({ authorization: sign }),
      rawBody,
    });

    expect(result.valid).toBe(true);
  });

  it("refuses a push signed with the API partner key once a push key is set", async () => {
    const { config } = setup();
    const connector = createShopeeConnector({ ...config, pushPartnerKey: "live-push-key" });

    const result = await connector.verifyWebhook(signed(JSON.stringify({ code: 4, shop_id: 1 })));

    expect(result.valid).toBe(false);
  });

  it("logs the code of a signed push SellBridge does not read", async () => {
    const { connector } = setup();
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    try {
      const result = await connector.verifyWebhook(signed(JSON.stringify({ code: 4, shop_id: 1 })));

      expect(result).toMatchObject({ valid: true, event: { topic: "other" } });
      expect(info).toHaveBeenCalledWith("shopee.push_ignored", { code: 4 });
    } finally {
      info.mockRestore();
    }
  });
});

describe("Shopee label", () => {
  const parcel = { order_sn: SERIAL, package_number: PACKAGE };
  const orderDetail = (status: string) =>
    success({
      order_list: [
        {
          order_sn: SERIAL,
          order_status: status,
          split_up: false,
          package_list: [{ package_number: PACKAGE }],
        },
      ],
    });

  it("arranges drop-off, requests the PDF and downloads the original provider file", async () => {
    let documentRequested = false;
    const { config, calls } = setup({
      "GET /api/v2/order/get_order_detail": () => orderDetail("READY_TO_SHIP"),
      "GET /api/v2/logistics/get_shipping_parameter": () =>
        success({ info_needed: { dropoff: [] } }),
      "POST /api/v2/logistics/ship_order": () =>
        jsonResponse({ request_id: "req-ship", error: "" }),
      "POST /api/v2/logistics/get_shipping_document_result": () =>
        success({
          result_list: [
            {
              ...parcel,
              ...(documentRequested
                ? { status: "READY" }
                : { fail_error: "logistics.shipping_document_should_print_first" }),
            },
          ],
        }),
      "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "BR001" }),
      "POST /api/v2/logistics/get_shipping_document_parameter": () =>
        success({
          result_list: [{ ...parcel, selectable_shipping_document_type: ["NORMAL_AIR_WAYBILL"] }],
        }),
      "POST /api/v2/logistics/create_shipping_document": () => {
        documentRequested = true;
        return success({ result_list: [parcel] });
      },
      "POST /api/v2/logistics/download_shipping_document": () =>
        new Response("%PDF-1.7\n", { headers: { "content-type": "application/octet-stream" } }),
    });

    const label = await getShopeeShippingLabel(config, STORE, SERIAL);

    expect(label.packageId).toBe(PACKAGE);
    expect(Buffer.from(label.bytes).toString()).toBe("%PDF-1.7\n");
    expect(calls.find((call) => call.path.endsWith("/ship_order"))?.json).toEqual({
      order_sn: SERIAL,
      dropoff: {},
    });
    expect(calls.find((call) => call.path.endsWith("/create_shipping_document"))?.json).toEqual({
      order_list: [
        { ...parcel, shipping_document_type: "NORMAL_AIR_WAYBILL", tracking_number: "BR001" },
      ],
    });
  });

  it("reports a pending document without creating another copy or downloading it", async () => {
    const { config, calls } = setup({
      "GET /api/v2/order/get_order_detail": () => orderDetail("PROCESSED"),
      "POST /api/v2/logistics/get_shipping_document_result": () =>
        success({
          result_list: [{ ...parcel, status: "PROCESSING" }],
        }),
    });

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (failure: unknown) => failure,
    );

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("reports the required invoice when the shop cannot arrange the shipment yet", async () => {
    const { config } = setup({
      "GET /api/v2/order/get_order_detail": () => orderDetail("READY_TO_SHIP"),
      "GET /api/v2/logistics/get_shipping_parameter": () =>
        success({ info_needed: { dropoff: [] } }),
      "POST /api/v2/logistics/ship_order": () =>
        refusal("logistics.lack_of_invoice_data", "pending invoice"),
    });

    await expect(getShopeeShippingLabel(config, STORE, SERIAL)).rejects.toThrow(
      /só libera a etiqueta depois que a nota fiscal da venda/,
    );
  });

  it.each([
    "/api/v2/logistics/get_shipping_document_parameter",
    "/api/v2/logistics/create_shipping_document",
  ])("tells the row reason when Shopee fails the whole document batch at %s", async (path) => {
    const { config } = setup({
      "GET /api/v2/order/get_order_detail": () => orderDetail("PROCESSED"),
      "POST /api/v2/logistics/get_shipping_document_result": () =>
        refusal("logistics.shipping_document_should_print_first", "should print first"),
      "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "BR001" }),
      "POST /api/v2/logistics/get_shipping_document_parameter": () =>
        success({
          result_list: [{ ...parcel, selectable_shipping_document_type: ["NORMAL_AIR_WAYBILL"] }],
        }),
      "POST /api/v2/logistics/create_shipping_document": () => success({ result_list: [parcel] }),
      [`POST ${path}`]: () =>
        jsonResponse({
          request_id: "req-batch",
          error: "common.batch_api_all_failed",
          message: "All failed, please check result_list for detail",
          response: { result_list: [{ ...parcel, fail_error: "logistics.lack_of_invoice_data" }] },
        }),
    });

    await expect(getShopeeShippingLabel(config, STORE, SERIAL)).rejects.toThrow(
      /só libera a etiqueta depois que a nota fiscal da venda/,
    );
  });
});

describe("Shopee pickup confirmation", () => {
  const SUPPLIER_ADDRESS_ID = 2_002;
  const pickupParameters = () =>
    success({
      info_needed: { pickup: ["address_id", "pickup_time_id"] },
      pickup: {
        address_list: [
          {
            address_id: 1_001,
            address_flag: ["default_address", "return_address"],
            address: "Avenida Paulista, 1000",
            district: "Bela Vista",
            city: "São Paulo",
            state: "SP",
            zipcode: "01310-100",
            time_slot_list: [{ pickup_time_id: "slot-a", date: 1_795_000_000 }],
          },
          {
            address_id: SUPPLIER_ADDRESS_ID,
            address_flag: ["pickup_address"],
            address: "Rua das Fábricas, 250",
            district: "Centro",
            city: "Divinópolis",
            state: "MG",
            zipcode: "35500-024",
            time_slot_list: [
              { pickup_time_id: "slot-b", date: 1_795_000_000, flags: ["recommended"] },
              { pickup_time_id: "slot-c", date: 1_795_086_400 },
            ],
          },
        ],
      },
    });
  const routes = (shipped: unknown[]) => ({
    "GET /api/v2/order/get_order_detail": () =>
      success({
        order_list: [
          {
            order_sn: SERIAL,
            order_status: "READY_TO_SHIP",
            split_up: false,
            package_list: [{ package_number: PACKAGE }],
          },
        ],
      }),
    "GET /api/v2/logistics/get_shipping_parameter": pickupParameters,
    "POST /api/v2/logistics/ship_order": ({ json }: { json: unknown }) => {
      shipped.push(json);
      return jsonResponse({ request_id: "req-ship", error: "" });
    },
  });

  it("lists every pickup address of the shop with the slot Shopee recommends", async () => {
    const { config } = setup(routes([]));

    const options = await readShopeePickupOptions(config, STORE, SERIAL);

    expect(options).toMatchObject({
      kind: "pickup",
      addresses: [
        { addressId: 1_001, zipcode: "01310-100", pickupTimeId: "slot-a" },
        {
          addressId: SUPPLIER_ADDRESS_ID,
          address: "Rua das Fábricas, 250",
          city: "Divinópolis",
          pickupTimeId: "slot-b",
          pickupDate: new Date(1_795_000_000_000),
        },
      ],
    });
  });

  it("never schedules the pickup on the shop's default address without a confirmation", async () => {
    const shipped: unknown[] = [];
    const { config } = setup(routes(shipped));

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (caught: unknown) => caught,
    );

    expect(hasMarketplaceCause(error, PICKUP_CONFIRMATION_CAUSE)).toBe(true);
    expect(shipped).toEqual([]);
  });

  it("schedules the pickup at the confirmed address and slot", async () => {
    const shipped: unknown[] = [];
    const { config } = setup(routes(shipped));

    await getShopeeShippingLabel(config, STORE, SERIAL, {
      pickup: { addressId: SUPPLIER_ADDRESS_ID, pickupTimeId: "slot-b" },
    }).catch(() => undefined);

    expect(shipped).toEqual([
      { order_sn: SERIAL, pickup: { address_id: SUPPLIER_ADDRESS_ID, pickup_time_id: "slot-b" } },
    ]);
  });

  it("refuses a confirmed slot Shopee no longer offers, without scheduling", async () => {
    const shipped: unknown[] = [];
    const { config } = setup(routes(shipped));

    await expect(
      getShopeeShippingLabel(config, STORE, SERIAL, {
        pickup: { addressId: SUPPLIER_ADDRESS_ID, pickupTimeId: "slot-gone" },
      }),
    ).rejects.toThrow(/mudou o endereço ou o horário/);
    expect(shipped).toEqual([]);
  });
});

function publishWith(
  product: Parameters<MarketplaceConnector["publishProduct"]>[1],
  routes: Record<string, Responder> = {},
) {
  const api = setup({
    ...catalogRoutes,
    "POST /api/v2/product/add_item": () => success({ item_id: ITEM_ID }),
    ...routes,
  });
  return {
    ...api,
    published: api.connector.publishProduct(STORE, product, publishHooks()),
    addItemCalls: () => api.calls.filter(({ path }) => path.endsWith("/add_item")),
  };
}

describe("Shopee listing data checked before add_item", () => {
  it.each([
    { unit: "PAR", sent: "PARES" },
    { unit: "MT", sent: "M" },
    { unit: "LT", sent: "LITRO" },
    { unit: "UN", sent: "UN" },
  ] as const)("sends the unit $unit as Shopee's $sent", async ({ unit, sent }) => {
    const { published, addItemCalls } = publishWith({
      ...PRODUCT,
      productFiscal: { ...PRODUCT.productFiscal, unit },
    });

    await published;

    expect(addItemCalls()[0]?.json).toMatchObject({ tax_info: { measure_unit: sent } });
  });

  it("sends a product without NCM with every tax field filled", async () => {
    const { published, addItemCalls } = publishWith({
      ...PRODUCT,
      productFiscal: { ncm: null, origin: 1, unit: "KG", cest: null },
    });

    await published;

    expect(addItemCalls()[0]?.json).toMatchObject({
      tax_info: { ncm: "00", origin: "1", measure_unit: "KG", cest: "00" },
    });
  });

  it("stops before add_item when the product's fiscal data has no origin", async () => {
    const { published, addItemCalls } = publishWith({
      ...PRODUCT,
      productFiscal: { ...PRODUCT.productFiscal, origin: null },
    });

    await expect(published).rejects.toThrow(
      "Falta a origem do produto nos dados fiscais do cadastro do fornecedor.",
    );
    expect(addItemCalls()).toEqual([]);
  });

  it("stops before add_item when the category requires a barcode the product lacks", async () => {
    const { published, addItemCalls } = publishWith(PRODUCT, {
      "GET /api/v2/product/get_item_limit": () => itemLimits("Mandatory"),
    });

    await expect(published).rejects.toThrow("Falta o código do produto no cadastro do fornecedor.");
    expect(addItemCalls()).toEqual([]);
  });

  it("sends the product's barcode where the category requires one", async () => {
    const { published, addItemCalls, calls } = publishWith(
      {
        ...PRODUCT,
        mercadoLivreAttributes: { ...PRODUCT.mercadoLivreAttributes, GTIN: "7891234567895" },
      },
      { "GET /api/v2/product/get_item_limit": () => itemLimits("Mandatory") },
    );

    await published;

    expect(addItemCalls()[0]?.json).toMatchObject({ gtin_code: "7891234567895" });
    expect(
      calls.find(({ path }) => path.endsWith("/get_item_limit"))?.query.get("category_id"),
    ).toBe("100021");
  });

  it("stops before add_item when the title passes the category's limit", async () => {
    const { published, addItemCalls } = publishWith(PRODUCT, {
      "GET /api/v2/product/get_item_limit": () =>
        itemLimits("Flexible", { item_name_length_limit: { min_limit: 1, max_limit: 20 } }),
    });

    await expect(published).rejects.toThrow("use até 20 letras (hoje tem 22)");
    expect(addItemCalls()).toEqual([]);
  });

  it("publishes as before when Shopee does not answer the category's limits", async () => {
    const { published, addItemCalls } = publishWith(PRODUCT, {
      "GET /api/v2/product/get_item_limit": () => refusal("error_server", "busy", 500),
    });

    await published;

    expect(addItemCalls()[0]?.json).toMatchObject({ gtin_code: "00" });
  });

  describe("for a listing with colours and sizes", () => {
    const models = [
      {
        targetId: "first",
        color: "Azul",
        size: "38",
        gtin: "7891234567895",
        priceCents: 10990,
        stock: 3,
      },
      {
        targetId: "second",
        color: "Azul",
        size: "39",
        gtin: "96385074",
        priceCents: 10990,
        stock: 2,
      },
    ];

    it("creates the hidden parent under the first variation's barcode where one is required", async () => {
      const { connector, calls } = setup({
        ...catalogRoutes,
        "GET /api/v2/product/get_item_limit": () => itemLimits("Mandatory"),
        "POST /api/v2/product/add_item": () => refusal("error_param", "stop here", 400),
      });

      await expect(publishModels(connector, models, groupHooks())).rejects.toThrow(
        "A Shopee recusou, e tentar de novo",
      );

      expect(calls.find(({ path }) => path.endsWith("/add_item"))?.json).toMatchObject({
        gtin_code: "7891234567895",
      });
    });

    it("names the variation without a barcode where the category requires one", async () => {
      const { connector, calls } = setup({
        ...catalogRoutes,
        "GET /api/v2/product/get_item_limit": () => itemLimits("Mandatory"),
      });

      await expect(
        publishModels(
          connector,
          models.map((model) => (model.targetId === "second" ? { ...model, gtin: null } : model)),
          groupHooks(),
        ),
      ).rejects.toThrow("Falta o código da variação Azul / 39 no cadastro do fornecedor.");
      expect(calls.some(({ path }) => path.endsWith("/add_item"))).toBe(false);
    });

    it("stops before add_item when a size option passes the category's limit", async () => {
      const { connector, calls } = setup({
        ...catalogRoutes,
        "GET /api/v2/product/get_item_limit": () =>
          itemLimits("Flexible", {
            tier_variation_option_length_limit: { min_limit: 1, max_limit: 3 },
          }),
      });

      await expect(
        publishModels(
          connector,
          models.map((model) => ({ ...model, color: "Azul celeste" })),
          groupHooks(),
        ),
      ).rejects.toThrow('A opção "Azul celeste" da grade passa do limite da Shopee');
      expect(calls.some(({ path }) => path.endsWith("/add_item"))).toBe(false);
    });
  });
});

describe("Shopee refusing a new listing for the shop", () => {
  it("tells the reseller to check the listing credits when add_item answers Item status error", async () => {
    const hooks = publishHooks();
    const { connector, calls } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () =>
        refusal("product.error_param_item_status", "Item status error"),
    });

    const failure = await connector.publishProduct(STORE, PRODUCT, hooks).catch((error) => error);

    expect(failure).toMatchObject({
      message: expect.stringContaining("Créditos de Anúncios"),
      details: { retryable: false },
      cause: {
        details: { causes: expect.arrayContaining(["product.error_param_item_status"]) },
      },
    });
    expect(hasMarketplaceCause(failure, "product.error_param_item_status")).toBe(true);
    expect(isRetryableError(failure)).toBe(false);
    expect(hooks.creationRejected).toHaveBeenCalledOnce();
    expect(calls.filter(({ path }) => path.endsWith("/add_item"))).toHaveLength(1);
  });

  it("says the shop reached its listing limit when add_item answers error_reach_shop_item_limit", async () => {
    const { connector } = setup({
      ...catalogRoutes,
      "POST /api/v2/product/add_item": () =>
        refusal("product.error_reach_shop_item_limit", "Item published item count reaches limit."),
    });

    await expect(connector.publishProduct(STORE, PRODUCT, publishHooks())).rejects.toMatchObject({
      message: expect.stringContaining("limite de anúncios da Shopee"),
      details: { retryable: false },
    });
  });
});
