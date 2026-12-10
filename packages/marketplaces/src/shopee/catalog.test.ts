import {
  SHOPEE_CATEGORY_GONE_REFUSAL,
  SHOPEE_NO_CATEGORY_REFUSAL,
} from "@sellbridge/shared/shopee-attributes";
import { describe, expect, it } from "vitest";
import {
  chosenCategory,
  readCategoryAttributes,
  readListingBrand,
  recommendCategory,
  searchCategories,
} from "./catalog.ts";
import type { ShopeeContext } from "./client.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type RecordedRequest,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const OTHER_STORE = { accessToken: "other-token", externalShopId: "818830766" };
const TITLE = "Bolsa feminina baguete";
const ONE_HOUR_IN_MS = 60 * 60 * 1000;
const NOON = new Date("2026-12-06T12:00:00Z");

const BAGS = 100_001;
const SHOULDER_BAGS = 100_021;
const BACKPACKS = 100_050;

const RECOMMEND = "GET /api/v2/product/category_recommend";
const TREE = "GET /api/v2/product/get_category";
const ATTRIBUTES = "GET /api/v2/product/get_attribute_tree";
const BRANDS = "GET /api/v2/product/get_brand_list";

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function leaf(categoryId: number, name: string) {
  return {
    category_id: categoryId,
    parent_category_id: BAGS,
    has_children: false,
    display_category_name: name,
  };
}

const BAGS_PARENT = {
  category_id: BAGS,
  parent_category_id: 0,
  has_children: true,
  display_category_name: "Bolsas Femininas",
};
const SHOULDER_BAGS_LEAF = leaf(SHOULDER_BAGS, "Bolsas de Ombro");
const BACKPACKS_LEAF = leaf(BACKPACKS, "Mochilas");

function treeOf(...categories: readonly unknown[]): Responder {
  return () => success({ category_list: categories });
}

function recommending(...categoryIds: readonly number[]): Responder {
  return () => success({ category_id: categoryIds });
}

function attributesOf(request: RecordedRequest) {
  const categoryId = Number(request.query.get("category_id_list"));
  return success({ list: [{ category_id: categoryId, attribute_tree: [] }] });
}

/** Two pages of brands: "Acme" on the first one, "Zenith" on the second. */
function brandPages(request: RecordedRequest) {
  if (request.query.get("offset") === "0") {
    return success({
      brand_list: [{ brand_id: 11, original_brand_name: "Acme" }],
      has_next_page: true,
      next_offset: 100,
    });
  }
  return success({
    brand_list: [{ brand_id: 22, original_brand_name: "Zenith" }],
    has_next_page: false,
  });
}

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const clock = { now: NOON };
  const context: ShopeeContext = {
    config: { partnerId: PARTNER_ID, partnerKey: PARTNER_KEY, retry: { retries: 0 } },
    fetchImplementation: api.fetchImplementation,
    now: () => clock.now,
    sleep: async () => {},
  };
  const callsTo = (route: string) =>
    api.calls.filter((call) => route === `${call.method} ${call.path}`).length;
  return { ...api, context, clock, routes, callsTo };
}

describe("recommendCategory", () => {
  it.each([
    ["an empty list", { request_id: "req-1", error: "", response: { category_id: [] } }],
    ["no list at all", { request_id: "req-1", error: "", response: {} }],
    ["a null list", { request_id: "req-1", error: "", response: { category_id: null } }],
    ["no response body", { request_id: "req-1", error: "" }],
  ])("asks the reseller to pick the category when Shopee suggests %s", async (_case, body) => {
    const { context, calls } = setup({
      [RECOMMEND]: () => jsonResponse(body),
    });

    const recommendation = recommendCategory(context, STORE, TITLE, "");

    await expect(recommendation).rejects.toMatchObject({
      message: SHOPEE_NO_CATEGORY_REFUSAL,
      details: { retryable: false },
    });
    expect(calls).toHaveLength(1);
  });

  it("reads the category tree once for publications of the same shop within the hour", async () => {
    const { context, clock, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF),
    });

    const first = await recommendCategory(context, STORE, TITLE, "");
    clock.now = new Date(NOON.getTime() + ONE_HOUR_IN_MS - 1);
    const second = await recommendCategory(context, STORE, TITLE, "");

    expect(first).toEqual({
      categoryId: SHOULDER_BAGS,
      path: ["Bolsas de Ombro", "Bolsas Femininas"],
    });
    expect(second).toEqual(first);
    expect(callsTo(TREE)).toBe(1);
    expect(callsTo(RECOMMEND)).toBe(2);
  });

  it("reads the category tree again after one hour", async () => {
    const { context, clock, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF),
    });

    await recommendCategory(context, STORE, TITLE, "");
    clock.now = new Date(NOON.getTime() + ONE_HOUR_IN_MS);
    await recommendCategory(context, STORE, TITLE, "");

    expect(callsTo(TREE)).toBe(2);
  });

  it("keeps one category tree per shop", async () => {
    const { context, calls, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF),
    });

    await recommendCategory(context, STORE, TITLE, "");
    await recommendCategory(context, OTHER_STORE, TITLE, "");

    expect(callsTo(TREE)).toBe(2);
    expect(calls.at(-1)?.query.get("shop_id")).toBe(OTHER_STORE.externalShopId);
  });

  it("reads the tree again when Shopee suggests a category the kept tree lacks", async () => {
    const { context, routes, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF),
    });
    await recommendCategory(context, STORE, TITLE, "");
    routes[RECOMMEND] = recommending(BACKPACKS);
    routes[TREE] = treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF, BACKPACKS_LEAF);

    const category = await recommendCategory(context, STORE, "Mochila escolar", "");

    expect(category).toEqual({ categoryId: BACKPACKS, path: ["Mochilas", "Bolsas Femininas"] });
    expect(callsTo(TREE)).toBe(2);
  });

  it("keeps the tree when another suggestion is a leaf it already knows", async () => {
    const { context, routes, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF),
    });
    await recommendCategory(context, STORE, TITLE, "");
    routes[RECOMMEND] = recommending(BACKPACKS, SHOULDER_BAGS);

    const category = await recommendCategory(context, STORE, TITLE, "");

    expect(category.categoryId).toBe(SHOULDER_BAGS);
    expect(callsTo(TREE)).toBe(1);
  });

  it("does not keep a category tree Shopee refused to send", async () => {
    const { context, routes, callsTo } = setup({
      [RECOMMEND]: recommending(SHOULDER_BAGS),
      [TREE]: () => refusal("error_server", "Something wrong. Please try later."),
    });
    await expect(recommendCategory(context, STORE, TITLE, "")).rejects.toMatchObject({
      code: "EXTERNAL_PROVIDER",
    });
    routes[TREE] = treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF);

    const category = await recommendCategory(context, STORE, TITLE, "");

    expect(category.categoryId).toBe(SHOULDER_BAGS);
    expect(callsTo(TREE)).toBe(2);
  });
});

describe("readCategoryAttributes", () => {
  it("reads the attributes of a category once per shop within the hour", async () => {
    const { context, callsTo } = setup({ [ATTRIBUTES]: attributesOf });

    const first = await readCategoryAttributes(context, STORE, SHOULDER_BAGS);
    const second = await readCategoryAttributes(context, STORE, SHOULDER_BAGS);

    expect(second).toEqual(first);
    expect(callsTo(ATTRIBUTES)).toBe(1);
  });

  it("reads each category and each shop on its own", async () => {
    const { context, callsTo } = setup({ [ATTRIBUTES]: attributesOf });
    await readCategoryAttributes(context, STORE, SHOULDER_BAGS);

    const otherCategory = await readCategoryAttributes(context, STORE, BACKPACKS);
    await readCategoryAttributes(context, OTHER_STORE, SHOULDER_BAGS);

    expect(otherCategory.category_id).toBe(BACKPACKS);
    expect(callsTo(ATTRIBUTES)).toBe(3);
  });

  it("reads the attributes again after one hour", async () => {
    const { context, clock, callsTo } = setup({ [ATTRIBUTES]: attributesOf });

    await readCategoryAttributes(context, STORE, SHOULDER_BAGS);
    clock.now = new Date(NOON.getTime() + ONE_HOUR_IN_MS);
    await readCategoryAttributes(context, STORE, SHOULDER_BAGS);

    expect(callsTo(ATTRIBUTES)).toBe(2);
  });
});

describe("readListingBrand", () => {
  it("reads each page of brands once for products of the same category", async () => {
    const { context, callsTo } = setup({ [BRANDS]: brandPages });

    const onSecondPage = await readListingBrand(context, STORE, SHOULDER_BAGS, "Zenith");
    const onFirstPage = await readListingBrand(context, STORE, SHOULDER_BAGS, "Acme");
    const again = await readListingBrand(context, STORE, SHOULDER_BAGS, "zenith");

    expect(onSecondPage).toEqual({ brand_id: 22, original_brand_name: "Zenith" });
    expect(onFirstPage).toEqual({ brand_id: 11, original_brand_name: "Acme" });
    expect(again).toEqual(onSecondPage);
    expect(callsTo(BRANDS)).toBe(2);
  });

  it("reads the brands of another category on their own", async () => {
    const { context, callsTo } = setup({ [BRANDS]: brandPages });
    await readListingBrand(context, STORE, SHOULDER_BAGS, "Acme");

    await readListingBrand(context, STORE, BACKPACKS, "Acme");

    expect(callsTo(BRANDS)).toBe(2);
  });
});

describe("chosenCategory", () => {
  it("places the picked category in the tree without asking Shopee to suggest one", async () => {
    const { context, callsTo } = setup({ [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF) });

    const category = await chosenCategory(context, STORE, SHOULDER_BAGS);

    expect(category).toEqual({
      categoryId: SHOULDER_BAGS,
      path: ["Bolsas de Ombro", "Bolsas Femininas"],
    });
    expect(callsTo(RECOMMEND)).toBe(0);
  });

  it("reads the tree again when the kept one does not have the picked category yet", async () => {
    const { context, routes, callsTo } = setup({ [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF) });
    await chosenCategory(context, STORE, SHOULDER_BAGS);
    routes[TREE] = treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF, BACKPACKS_LEAF);

    const category = await chosenCategory(context, STORE, BACKPACKS);

    expect(category.categoryId).toBe(BACKPACKS);
    expect(callsTo(TREE)).toBe(2);
  });

  it.each([
    ["is no longer in the tree", BACKPACKS],
    ["now has subcategories", BAGS],
  ])("asks for another pick when the category %s", async (_case, categoryId) => {
    const { context, callsTo } = setup({ [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF) });

    const category = chosenCategory(context, STORE, categoryId);

    await expect(category).rejects.toMatchObject({
      message: SHOPEE_CATEGORY_GONE_REFUSAL,
      details: { retryable: false },
    });
    expect(callsTo(TREE)).toBe(2);
  });
});

describe("searchCategories", () => {
  it("lists the leaf categories whose names have the words typed, from the top down", async () => {
    const { context } = setup({
      [TREE]: treeOf(BAGS_PARENT, SHOULDER_BAGS_LEAF, BACKPACKS_LEAF),
    });

    const options = await searchCategories(context, STORE, "mochila");

    expect(options).toEqual([{ categoryId: BACKPACKS, path: ["Bolsas Femininas", "Mochilas"] }]);
  });
});
