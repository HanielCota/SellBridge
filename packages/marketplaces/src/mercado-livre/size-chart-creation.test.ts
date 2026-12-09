import { describe, expect, it } from "vitest";
import {
  type ChartSpec,
  chartRequest,
  chartSpecSchema,
  specAttributes,
} from "./size-chart-creation.ts";
import { type BodyMeasure, standardSizeSystem } from "./standard-size-measures.ts";

function spec(attributes: readonly Record<string, unknown>[]): ChartSpec {
  return chartSpecSchema.parse({
    input: { groups: [{ components: [{ components: [{ attributes }] }] }] },
  });
}

const MEASURES: readonly BodyMeasure[] = ["chest", "waist", "hip", "foot"];

const GRID = ["grid_filter", "required"];

/** A pants sheet shaped like the documented PANTS_TEST one: body measures and a size list. */
const pantsSpec = spec([
  {
    id: "GENDER",
    tags: [...GRID, "grid_template_required"],
    values: [{ id: "339666", name: "Feminino" }],
  },
  { id: "BRAND", tags: GRID },
  { id: "SIZE", value_type: "string", tags: ["required", "main_attribute_candidate"] },
  {
    id: "FILTRABLE_SIZE",
    value_type: "list",
    tags: ["required", "multivalued"],
    values: ["34", "36", "38", "40", "42", "44", "46", "48", "50", "52", "54"].map(
      (name, index) => ({
        id: String(4_147_700 + index),
        name,
      }),
    ),
  },
  { id: "WAIST_CIRCUMFERENCE_FROM", value_type: "number_unit", tags: ["required"] },
  { id: "HIP_CIRCUMFERENCE_FROM", value_type: "number_unit", tags: ["required"] },
  { id: "THIGH_CIRCUMFERENCE_FROM", value_type: "number_unit", tags: [] },
]);

const shoesSpec = spec([
  { id: "GENDER", tags: GRID },
  { id: "BRAND", tags: GRID },
  { id: "FOOT_LENGTH", value_type: "number_unit", tags: ["required"] },
  { id: "BR_SIZE", value_type: "number_unit", tags: ["main_attribute_candidate"] },
  { id: "MANUFACTURER_SIZE", value_type: "string", tags: ["main_attribute_candidate"] },
]);

const pants = { domainId: "PANTS", gender: "Feminino", brand: "Acme", size: "M", attributes: [] };

describe("standard size tables", () => {
  it("picks the women's letters table for a women's letter size", () => {
    expect(standardSizeSystem({ gender: "Feminino", size: "gg", measuresFeet: false })?.label).toBe(
      "Letras",
    );
  });

  it("picks the numbered table for a numbered size", () => {
    expect(
      standardSizeSystem({ gender: "Masculino", size: "42", measuresFeet: false })?.label,
    ).toBe("Numeracao");
  });

  it("has no table for children or a one-size item", () => {
    expect(standardSizeSystem({ gender: "Meninas", size: "M", measuresFeet: false })).toBeNull();
    expect(
      standardSizeSystem({ gender: "Feminino", size: "Único", measuresFeet: false }),
    ).toBeNull();
  });

  it("measures shoes by foot length for any gender", () => {
    const shoes = standardSizeSystem({ gender: "Sem gênero", size: "40", measuresFeet: true });

    expect(shoes?.rows.find(({ size }) => size === "40")?.measures.foot?.fromCm).toBe(26.5);
  });

  it.each([
    ["Feminino", "PP"],
    ["Feminino", "34"],
    ["Masculino", "PP"],
    ["Masculino", "36"],
    ["Feminino", "40"],
  ])("grows every measure from one %s size to the next (%s table)", (gender, size) => {
    const rows = standardSizeSystem({ gender, size, measuresFeet: size === "40" })?.rows ?? [];

    const grows = rows.slice(1).every((row, index) => {
      const previous = rows[index]?.measures ?? {};
      return MEASURES.every(
        (measure) => (row.measures[measure]?.fromCm ?? 0) > (previous[measure]?.fromCm ?? -1),
      );
    });

    expect(rows.length).toBeGreaterThan(1);
    expect(grows).toBe(true);
  });
});

describe("chart request", () => {
  it("builds a women's letters chart with the measures and size list the sheet requires", () => {
    const request = chartRequest(pantsSpec, pants);

    expect(request).toMatchObject({
      names: { MLB: "Medidas Feminino Letras" },
      domain_id: "PANTS",
      site_id: "MLB",
      main_attribute: { attributes: [{ site_id: "MLB", id: "SIZE" }] },
      attributes: [
        { id: "GENDER", values: [{ id: "339666", name: "Feminino" }] },
        { id: "BRAND", values: [{ name: "Acme" }] },
      ],
    });
    const medium = "rows" in request ? request.rows[2] : undefined;
    expect(medium).toEqual({
      attributes: [
        { id: "SIZE", values: [{ name: "M" }] },
        {
          id: "FILTRABLE_SIZE",
          values: [
            { id: "4147703", name: "40" },
            { id: "4147704", name: "42" },
          ],
        },
        { id: "WAIST_CIRCUMFERENCE_FROM", values: [{ name: "72 cm" }] },
        { id: "HIP_CIRCUMFERENCE_FROM", values: [{ name: "98 cm" }] },
      ],
    });
  });

  it("builds a shoe chart keyed by the Brazilian size with the foot length", () => {
    const request = chartRequest(shoesSpec, { ...pants, domainId: "SNEAKERS", size: "40" });

    const row =
      "rows" in request
        ? request.rows.find((built) => built.attributes[0]?.values[0]?.name === "40 BR")
        : undefined;
    expect("main_attribute" in request && request.main_attribute.attributes[0]?.id).toBe("BR_SIZE");
    expect(row?.attributes).toContainEqual({ id: "FOOT_LENGTH", values: [{ name: "26,5 cm" }] });
  });

  it("creates nothing when the sheet requires a measure the standard tables lack", () => {
    const sheet = spec([
      ...specAttributes(pantsSpec),
      { id: "THIGH_CIRCUMFERENCE_FROM", value_type: "number_unit", tags: ["required"] },
    ]);

    expect(chartRequest(sheet, pants)).toEqual({ unsupported: "THIGH_CIRCUMFERENCE_FROM" });
  });

  it("creates nothing without a brand", () => {
    expect(chartRequest(pantsSpec, { ...pants, brand: "" })).toEqual({ unsupported: "BRAND" });
  });

  it("creates nothing for a size in no standard table", () => {
    expect(chartRequest(pantsSpec, { ...pants, size: "Único" })).toEqual({ unsupported: "SIZE" });
  });

  it("creates nothing when the size list has none of the row's sizes", () => {
    const sheet = spec(
      specAttributes(pantsSpec).map((attribute) =>
        attribute.id === "FILTRABLE_SIZE"
          ? { ...attribute, values: [{ id: "1", name: "XS" }] }
          : attribute,
      ),
    );

    expect(chartRequest(sheet, pants)).toEqual({ unsupported: "FILTRABLE_SIZE" });
  });

  it("takes a chart-level field the sheet requires from the item", () => {
    const sheet = spec([...specAttributes(shoesSpec), { id: "STYLE", tags: GRID }]);

    const withStyle = chartRequest(sheet, {
      ...pants,
      size: "40",
      attributes: [{ id: "STYLE", value_name: "Casual" }],
    });

    expect(chartRequest(sheet, { ...pants, size: "40" })).toEqual({ unsupported: "STYLE" });
    expect("attributes" in withStyle && withStyle.attributes).toContainEqual({
      id: "STYLE",
      values: [{ name: "Casual" }],
    });
  });

  it("names a men's chart after its gender and table", () => {
    const request = chartRequest(pantsSpec, { ...pants, gender: "Masculino" });

    expect(request).toMatchObject({ names: { MLB: "Medidas Masculino Letras" } });
  });
});
