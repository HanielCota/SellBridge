import { z } from "zod";
import {
  type BodyMeasure,
  type MeasureRange,
  normalizedSize,
  type StandardSizeRow,
  type StandardSizeSystem,
  standardSizeSystem,
} from "./standard-size-measures.ts";

/**
 * Building a SPECIFIC size chart from the chart sheet Mercado Livre gives for a domain
 * (`POST /domains/{id}/technical_specs?section=grids`), per the official "Gerenciar tabela de
 * medidas" and "Primeiros passos" pages read on 2026-12-08. Attributes tagged `grid_filter`
 * (GENDER, BRAND) go once at chart level; every other `required` one goes in each row, and one
 * attribute is the row's main size.
 */

const SITE_ID = "MLB";
const MAX_CHART_NAME_LENGTH = 60;

const specValueSchema = z.object({
  id: z.string().max(60).optional(),
  name: z.string().max(255),
});

const specAttributeSchema = z.object({
  id: z.string().min(1).max(120),
  value_type: z.string().max(40).optional(),
  tags: z.array(z.string().max(60)).max(40).default([]),
  values: z.array(specValueSchema).max(500).optional(),
  default_unit_id: z.string().max(20).optional(),
});

const specComponentSchema = z.object({
  attributes: z.array(specAttributeSchema).max(200).optional(),
});

export const chartSpecSchema = z.object({
  input: z.object({
    groups: z
      .array(
        z.object({
          components: z
            .array(
              specComponentSchema.extend({
                components: z.array(specComponentSchema).max(200).optional(),
              }),
            )
            .max(200)
            .default([]),
        }),
      )
      .max(50)
      .default([]),
  }),
});

export type ChartSpec = z.infer<typeof chartSpecSchema>;
type SpecAttribute = z.infer<typeof specAttributeSchema>;

interface ChartValue {
  id?: string | undefined;
  name: string;
}

interface ChartAttribute {
  id: string;
  values: ChartValue[];
}

export interface ChartRequest {
  names: Record<string, string>;
  domain_id: string;
  site_id: string;
  main_attribute: { attributes: { site_id: string; id: string }[] };
  attributes: ChartAttribute[];
  rows: { attributes: ChartAttribute[] }[];
}

export interface ChartItem {
  /** Without the site prefix: "PANTS". */
  domainId: string;
  gender: string;
  brand: string;
  size: string;
  /** The item's other attributes, for a chart-level field the sheet requires (STYLE). */
  attributes: readonly { id: string; value_name: string }[];
}

/** Why no chart can be built: the attribute SellBridge has no value for. */
export interface UnsupportedChart {
  unsupported: string;
}

const MEASURE_ATTRIBUTE = /^(CHEST|BUST|WAIST|HIP)_CIRCUMFERENCE_(FROM|TO)$/;
const MEASURE_OF_PREFIX: Readonly<Record<string, BodyMeasure>> = {
  CHEST: "chest",
  BUST: "chest",
  WAIST: "waist",
  HIP: "hip",
};
const FOOT_LENGTH = "FOOT_LENGTH";
const MAIN_SIZE_CANDIDATES = ["SIZE", "BR_SIZE", "MANUFACTURER_SIZE"] as const;

/** Every attribute of the sheet, whatever component it sits in. */
export function specAttributes(spec: ChartSpec): SpecAttribute[] {
  return spec.input.groups.flatMap(({ components }) =>
    components.flatMap((component) => [
      ...(component.attributes ?? []),
      ...(component.components ?? []).flatMap((inner) => inner.attributes ?? []),
    ]),
  );
}

function hasTag(attribute: SpecAttribute, tag: string): boolean {
  return attribute.tags.includes(tag);
}

function isNumericSize(size: string): boolean {
  return /^\d{1,3}$/.test(size.trim());
}

function centimetres(value: number): string {
  return `${String(value).replace(".", ",")} cm`;
}

function chartName(gender: string, system: StandardSizeSystem): string {
  const name = `Medidas ${gender} ${system.label}`
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return name.slice(0, MAX_CHART_NAME_LENGTH);
}

function mainSizeAttribute(rowAttributes: readonly SpecAttribute[], size: string): string | null {
  const ids = new Set(rowAttributes.map(({ id }) => id));
  const usable = MAIN_SIZE_CANDIDATES.filter(
    (id) => ids.has(id) && (id !== "BR_SIZE" || isNumericSize(size)),
  );
  return usable[0] ?? null;
}

function sizeValue(attributeId: string, size: string): string {
  return attributeId === "BR_SIZE" ? `${size} BR` : size;
}

function measureValue(attributeId: string, row: StandardSizeRow): string | null {
  if (attributeId === FOOT_LENGTH) {
    const foot = row.measures.foot;
    return foot === undefined ? null : centimetres(foot.fromCm);
  }
  const match = MEASURE_ATTRIBUTE.exec(attributeId);
  const measure = match?.[1] === undefined ? undefined : MEASURE_OF_PREFIX[match[1]];
  if (measure === undefined) {
    return null;
  }
  const measured: MeasureRange | undefined = row.measures[measure];
  if (measured === undefined) {
    return null;
  }
  return centimetres(match?.[2] === "TO" ? measured.toCm : measured.fromCm);
}

/** The list values (FILTRABLE_SIZE) the row's size stands for, with the ids the sheet gives. */
function listValues(attribute: SpecAttribute, row: StandardSizeRow): ChartValue[] {
  const wanted = new Set([row.size, ...row.equivalentSizes].map(normalizedSize));
  const values = (attribute.values ?? []).filter(({ name }) => wanted.has(normalizedSize(name)));
  return hasTag(attribute, "multivalued") ? values : values.slice(0, 1);
}

function rowAttribute(
  attribute: SpecAttribute,
  row: StandardSizeRow,
): ChartAttribute | UnsupportedChart {
  if (attribute.value_type === "list") {
    const values = listValues(attribute, row);
    return values.length === 0 ? { unsupported: attribute.id } : { id: attribute.id, values };
  }
  if (attribute.id === "SIZE" || attribute.id === "MANUFACTURER_SIZE") {
    return { id: attribute.id, values: [{ name: row.size }] };
  }
  if (attribute.id === "BR_SIZE" && isNumericSize(row.size)) {
    return { id: attribute.id, values: [{ name: sizeValue("BR_SIZE", row.size) }] };
  }
  const measure = measureValue(attribute.id, row);
  return measure === null
    ? { unsupported: attribute.id }
    : { id: attribute.id, values: [{ name: measure }] };
}

function chartRow(
  rowAttributes: readonly SpecAttribute[],
  main: string,
  row: StandardSizeRow,
): { attributes: ChartAttribute[] } | UnsupportedChart {
  const attributes: ChartAttribute[] = [
    { id: main, values: [{ name: sizeValue(main, row.size) }] },
  ];
  for (const attribute of rowAttributes) {
    if (attribute.id === main || !hasTag(attribute, "required")) {
      continue;
    }
    const built = rowAttribute(attribute, row);
    if ("unsupported" in built) {
      return built;
    }
    attributes.push(built);
  }
  return { attributes };
}

function gridAttribute(
  attribute: SpecAttribute,
  item: ChartItem,
): ChartAttribute | UnsupportedChart {
  const given: Readonly<Record<string, string>> = { GENDER: item.gender, BRAND: item.brand };
  const name = (
    given[attribute.id] ??
    item.attributes.find(({ id }) => id === attribute.id)?.value_name ??
    ""
  ).trim();
  if (name === "") {
    return { unsupported: attribute.id };
  }
  const known = attribute.values?.find(
    (value) => normalizedSize(value.name) === normalizedSize(name),
  );
  return { id: attribute.id, values: [known ?? { name }] };
}

function gridAttributes(
  attributes: readonly SpecAttribute[],
  item: ChartItem,
): ChartAttribute[] | UnsupportedChart {
  const required = attributes.filter(
    (attribute) =>
      hasTag(attribute, "grid_filter") &&
      (hasTag(attribute, "required") || attribute.id === "GENDER" || attribute.id === "BRAND"),
  );
  const built: ChartAttribute[] = [];
  for (const attribute of required) {
    const value = gridAttribute(attribute, item);
    if ("unsupported" in value) {
      return value;
    }
    built.push(value);
  }
  return built;
}

/**
 * The chart SellBridge creates for the item: every size of the standard table that has the
 * item's size, with the measures the sheet requires. Unsupported when the sheet asks for
 * something the standard tables do not have, or the item's size is in none of them.
 */
export function chartRequest(spec: ChartSpec, item: ChartItem): ChartRequest | UnsupportedChart {
  const attributes = specAttributes(spec);
  const rowAttributes = attributes.filter((attribute) => !hasTag(attribute, "grid_filter"));
  const measuresFeet = rowAttributes.some(({ id }) => id === FOOT_LENGTH);
  const system = standardSizeSystem({ gender: item.gender, size: item.size, measuresFeet });
  if (system === null) {
    return { unsupported: "SIZE" };
  }
  const main = mainSizeAttribute(rowAttributes, item.size);
  if (main === null) {
    return { unsupported: "MAIN_ATTRIBUTE" };
  }
  const grid = gridAttributes(attributes, item);
  if ("unsupported" in grid) {
    return grid;
  }
  const rows: { attributes: ChartAttribute[] }[] = [];
  for (const row of system.rows) {
    const built = chartRow(rowAttributes, main, row);
    if ("unsupported" in built) {
      return built;
    }
    rows.push(built);
  }
  return {
    names: { [SITE_ID]: chartName(item.gender, system) },
    domain_id: item.domainId,
    site_id: SITE_ID,
    main_attribute: { attributes: [{ site_id: SITE_ID, id: main }] },
    attributes: grid,
    rows,
  };
}

function specQueryAttribute(id: string, name: string) {
  return { id, value_name: name, values: [{ name }] };
}

/** The body of the chart sheet request: the item's gender and brand. */
export function chartSpecQuery(item: Pick<ChartItem, "gender" | "brand">) {
  const brand = item.brand === "" ? [] : [specQueryAttribute("BRAND", item.brand)];
  return { attributes: [specQueryAttribute("GENDER", item.gender), ...brand] };
}
