import { describe, expect, it, vi } from "vitest";
import { takesSheetValues } from "./category-choice.ts";
import { fichaAttributeSchema } from "./category-ficha.ts";
import { FOOTWEAR_ATTRIBUTES } from "./fixtures/category-footwear.ts";
import { createMercadoLivreConnector } from "./mercado-livre-connector.ts";

/*
 * A botinha whose sheet says "Bota" landed in Sandálias e Chinelos (MLB273770), the title's first
 * guess, whose "Tipo de calçado" has no "Bota": Mercado Livre dropped the value and the item was
 * refused for missing it. Botas (MLB272202) has no "Tipo de calçado" at all (public API, 01/12).
 */
const SANDALS = FOOTWEAR_ATTRIBUTES.map((attribute) => fichaAttributeSchema.parse(attribute));
const BOOTS = SANDALS.filter(({ id }) => id !== "FOOTWEAR_TYPE");
const DEFINITIONS: Readonly<Record<string, unknown>> = { MLB273770: SANDALS, MLB272202: BOOTS };
const store = { externalShopId: "999", accessToken: "APP_USR-token" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function connectorGuessing(guesses: readonly string[]) {
  const createdItems: { category_id: string }[] = [];
  const fetchImplementation = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = init?.method ?? "GET";
    const path = url.pathname;
    if (method === "POST" && path === "/items") {
      createdItems.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
      return json(201, { id: "MLB1" });
    }
    if (method === "POST") return json(201, { required_attributes: [] });
    if (path === "/users/999/items/search") return json(200, { results: [], paging: { total: 0 } });
    if (path === "/users/999") return json(200, { tags: ["user_product_seller"] });
    if (path === "/sites/MLB/domain_discovery/search") {
      return json(
        200,
        guesses.map((id) => ({ category_id: id })),
      );
    }
    const category = /^\/categories\/(\w+)\/attributes$/.exec(path)?.[1];
    if (category !== undefined) return json(200, DEFINITIONS[category] ?? []);
    if (path.startsWith("/categories/")) return json(200, { name: "Botas" });
    return json(404, { message: `rota não mapeada ${path}` });
  });
  const ml = createMercadoLivreConnector({
    clientId: "123456",
    clientSecret: "segredo",
    fetchImplementation,
    retry: { sleep: async () => {}, random: () => 0 },
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  return { ml, createdItems };
}

function botinha(footwearType: string) {
  return {
    idempotencyKey: "l1:s1",
    title: "Botinha Feminina Couro Salto Bloco",
    description: "Botinha de couro.",
    priceCents: 15990,
    stock: 3,
    sku: "BOT-1",
    imageUrls: ["https://img/1.jpg"],
    mercadoLivreAttributes: {
      BRAND: "Marca Própria",
      MODEL: "BT-1",
      COLOR: "Preto",
      SIZE: "36",
      GENDER: "Feminino",
      FOOTWEAR_TYPE: footwearType,
    },
  };
}

describe("choosing the Mercado Livre category", () => {
  it("publishes a boot in the boots guess when the first guess is sandals", async () => {
    const { ml, createdItems } = connectorGuessing(["MLB273770", "MLB272202"]);

    await ml.publishProduct(store, botinha("Bota"));

    expect(createdItems[0]?.category_id).toBe("MLB272202");
  });

  it("keeps the first guess when it takes the sheet's footwear type", async () => {
    const { ml, createdItems } = connectorGuessing(["MLB273770", "MLB272202"]);

    await ml.publishProduct(store, botinha("sandalia"));

    expect(createdItems[0]?.category_id).toBe("MLB273770");
  });
});

describe("takesSheetValues", () => {
  it("refuses a footwear type missing from the category's list", () => {
    expect(takesSheetValues(SANDALS, { FOOTWEAR_TYPE: "Bota" })).toBe(false);
  });

  it("takes any colour, since colour is free text", () => {
    expect(takesSheetValues(SANDALS, { COLOR: "Nude" })).toBe(true);
  });
});
