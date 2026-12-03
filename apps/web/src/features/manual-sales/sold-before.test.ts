import { describe, expect, it } from "vitest";
import { inSaleOrder } from "./sold-before";

describe("inSaleOrder", () => {
  it("keeps the latest sale first, whatever order the catalog returned", () => {
    const products = [{ id: "sandal" }, { id: "slide" }];

    const ordered = inSaleOrder(["slide", "sandal"], products);

    expect(ordered.map((product) => product.id)).toEqual(["slide", "sandal"]);
  });

  it("leaves out a product that is no longer for sale", () => {
    const products = [{ id: "slide" }];

    const ordered = inSaleOrder(["gone", "slide"], products);

    expect(ordered.map((product) => product.id)).toEqual(["slide"]);
  });
});
