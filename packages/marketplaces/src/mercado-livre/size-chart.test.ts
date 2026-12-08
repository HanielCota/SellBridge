import { describe, expect, it } from "vitest";
import { fichaAttributeSchema } from "./category-ficha.ts";
import { chartSchema, chartsToTry, matchingRowId, usesSizeChart } from "./size-chart.ts";

function chart(sizes: readonly string[], mainAttributeId = "SIZE") {
  return chartSchema.parse({
    id: "10",
    main_attribute_id: mainAttributeId,
    rows: sizes.map((size, index) => ({
      id: `10:${index + 1}`,
      attributes: [{ id: mainAttributeId, values: [{ name: size }] }],
    })),
  });
}

describe("usesSizeChart", () => {
  it("is true when the category sheet has a size chart field", () => {
    expect(
      usesSizeChart([
        fichaAttributeSchema.parse({ id: "SIZE_GRID_ID", name: "Guia", value_type: "grid_id" }),
      ]),
    ).toBe(true);
  });

  it("is false for a category without one", () => {
    expect(usesSizeChart([fichaAttributeSchema.parse({ id: "BRAND", name: "Marca" })])).toBe(false);
  });
});

describe("chartsToTry", () => {
  it("tries the seller's own chart, then the brand's, then the standard one", () => {
    const order = chartsToTry([
      { id: "1", type: "STANDARD" },
      { id: "2", type: "BRAND" },
      { id: "3" },
      { id: "4", type: "SPECIFIC" },
    ]);

    expect(order.map(({ id }) => id)).toEqual(["4", "2", "1", "3"]);
  });

  it("reads at most five charts", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ id: String(index), type: "SPECIFIC" }));

    expect(chartsToTry(many)).toHaveLength(5);
  });

  it("returns nothing when no chart was found", () => {
    expect(chartsToTry([])).toEqual([]);
  });
});

describe("matchingRowId", () => {
  it("finds the row of the item's size, ignoring case and spaces", () => {
    expect(matchingRowId(chart(["P", "M", "G"]), " m ")).toBe("10:2");
  });

  it("finds the only row of a one-size chart", () => {
    expect(matchingRowId(chart(["Único"]), "único")).toBe("10:1");
  });

  it("reads the chart's main size column", () => {
    expect(matchingRowId(chart(["38", "40"], "BR_SIZE"), "40")).toBe("10:2");
  });

  it("is null when no row has the size", () => {
    expect(matchingRowId(chart(["P", "G"]), "M")).toBeNull();
  });

  it("is null for an empty size", () => {
    expect(matchingRowId(chart(["P"]), "  ")).toBeNull();
  });

  it("is null for a chart without rows", () => {
    expect(matchingRowId(chart([]), "M")).toBeNull();
  });
});
