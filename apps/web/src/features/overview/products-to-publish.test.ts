import { describe, expect, it } from "vitest";
import { PRODUCTS_TO_PUBLISH_LIMIT, productsToPublish } from "./products-to-publish";

function product(
  overrides: Partial<{ id: string; stock: number; published: boolean; recentUnitsSold: number }>,
) {
  return { id: "p", stock: 5, published: false, recentUnitsSold: 3, ...overrides };
}

describe("productsToPublish", () => {
  it("keeps products that sell, are in stock and are not listed yet", () => {
    const products = [product({ id: "a" }), product({ id: "b" })];

    const result = productsToPublish(products);

    expect(result.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("leaves out products nobody bought recently", () => {
    const result = productsToPublish([product({ id: "a", recentUnitsSold: 0 })]);

    expect(result).toEqual([]);
  });

  it("leaves out sold-out and already listed products", () => {
    const products = [product({ id: "a", stock: 0 }), product({ id: "b", published: true })];

    const result = productsToPublish(products);

    expect(result).toEqual([]);
  });

  it("keeps at most the limit, in the order received", () => {
    const products = ["a", "b", "c", "d", "e", "f"].map((id) => product({ id }));

    const result = productsToPublish(products);

    expect(result).toHaveLength(PRODUCTS_TO_PUBLISH_LIMIT);
    expect(result[0]?.id).toBe("a");
  });
});
