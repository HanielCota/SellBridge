import { createHash } from "node:crypto";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { marketplaceError } from "../errors.ts";
import type { SizeChartCreationJournal, StoreCredentials } from "../types.ts";
import type { FichaAttribute } from "./category-ficha.ts";
import { type MercadoLivreContext, requestJson } from "./client.ts";
import {
  type ChartItem,
  type ChartRequest,
  chartRequest,
  chartSpecQuery,
  chartSpecSchema,
} from "./size-chart-creation.ts";
import { normalizedSize } from "./standard-size-measures.ts";

/**
 * Size charts of fashion items, from the official "Tabelas de medidas" pages
 * (developers.mercadolivre.com.br/pt_br/primeiros-pasos and /gerenciar-tabela-de-medida, read on
 * 2026-12-06). A category takes one when its sheet has a `grid_id` attribute (SIZE_GRID_ID); the
 * item then names the chart and the chart's row of its size (SIZE_GRID_ROW_ID).
 */

const SITE_ID = "MLB";
const SEARCH_PAGE_SIZE = 50;
/** Charts read for a matching row; past this the search is too broad to trust the pick. */
const MAX_CHARTS_READ = 5;
const MAX_LOGGED_REASON_LENGTH = 300;
const DEFINITIVE_CREATION_REFUSALS = new Set([400, 401, 403, 404, 422, 429]);
/** The seller's own chart first, then the brand's, then Mercado Livre's standard one. */
const CHART_TYPE_ORDER: readonly string[] = ["SPECIFIC", "BRAND", "STANDARD"];

const chartIdSchema = z.union([z.string().min(1).max(40), z.number().int().nonnegative()]);

const categoryDomainSchema = z.object({
  settings: z.object({ catalog_domain: z.string().max(120).nullable().optional() }).optional(),
});

export const chartSearchSchema = z.object({
  charts: z.array(z.object({ id: chartIdSchema, type: z.string().max(40).optional() })).max(500),
});

const rowAttributeSchema = z.object({
  id: z.string().max(120),
  values: z
    .array(z.object({ name: z.string().max(255).nullable().optional() }))
    .max(100)
    .default([]),
});

export const chartSchema = z.object({
  id: chartIdSchema,
  main_attribute_id: z.string().max(120).nullable().optional(),
  rows: z
    .array(
      z.object({ id: z.string().min(1).max(60), attributes: z.array(rowAttributeSchema).max(100) }),
    )
    .max(200)
    .default([]),
});

type FoundChart = z.infer<typeof chartSearchSchema>["charts"][number];
type Chart = z.infer<typeof chartSchema>;

export interface SizeChartAttribute {
  id: "SIZE_GRID_ID" | "SIZE_GRID_ROW_ID";
  value_name: string;
}

/** Whether the category's items must name a size chart. */
export function usesSizeChart(definitions: readonly FichaAttribute[]): boolean {
  return definitions.some(({ value_type }) => value_type === "grid_id");
}

function typeRank(chart: FoundChart): number {
  const rank = CHART_TYPE_ORDER.indexOf(chart.type ?? "");
  return rank === -1 ? CHART_TYPE_ORDER.length : rank;
}

/** The charts in the order they are tried, at most `MAX_CHARTS_READ`. */
export function chartsToTry(charts: readonly FoundChart[]): FoundChart[] {
  return charts
    .toSorted((left, right) => typeRank(left) - typeRank(right))
    .slice(0, MAX_CHARTS_READ);
}

/** A Brazilian shoe size reads "40 BR" in a chart and "40" on the item. */
function rowSize(value: string): string {
  return normalizedSize(value).replace(/ br$/, "");
}

/**
 * The row whose size is the product's: its SIZE (the size the listing shows) or the chart's main
 * size column. Null when no row has it.
 */
export function matchingRowId(chart: Chart, size: string): string | null {
  const wanted = rowSize(size);
  if (wanted === "") {
    return null;
  }
  const sizeColumns = new Set(["SIZE", chart.main_attribute_id ?? "SIZE"]);
  const row = chart.rows.find(({ attributes }) =>
    attributes.some(
      ({ id, values }) =>
        sizeColumns.has(id) && values.some(({ name }) => rowSize(name ?? "") === wanted),
    ),
  );
  return row?.id ?? null;
}

function valueOf(attributes: readonly { id: string; value_name: string }[], id: string): string {
  return attributes.find((attribute) => attribute.id === id)?.value_name.trim() ?? "";
}

/** The category's domain as the chart search takes it: "MLB-PANTS" becomes "PANTS". */
async function readChartDomain(
  context: MercadoLivreContext,
  store: StoreCredentials,
  categoryId: string,
): Promise<string | null> {
  let category: z.infer<typeof categoryDomainSchema>;
  try {
    category = await requestJson(context, {
      schema: categoryDomainSchema,
      path: `/categories/${encodeURIComponent(categoryId)}`,
      init: { accessToken: store.accessToken },
    });
  } catch (error) {
    if (!isLookupRefusal(error)) {
      throw error;
    }
    logger.warn("mercado_livre.size_chart_category_refused", { categoryId });
    return null;
  }
  const domain = category.settings?.catalog_domain?.trim() ?? "";
  if (domain === "") {
    return null;
  }
  return domain.startsWith(`${SITE_ID}-`) ? domain.slice(SITE_ID.length + 1) : domain;
}

/** A refusal of the lookup itself (an inactive domain, say): Mercado Livre then judges the item. */
function isLookupRefusal(error: unknown): boolean {
  if (!isAppError(error) || error.code !== "EXTERNAL_PROVIDER") {
    return false;
  }
  const status = error.details.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}

async function searchCharts(
  context: MercadoLivreContext,
  store: StoreCredentials,
  search: { domainId: string; gender: string; brand: string },
): Promise<FoundChart[]> {
  const sellerId = Number(store.externalShopId);
  if (!Number.isSafeInteger(sellerId)) {
    throw new Error(`Mercado Livre seller id is not a number: ${store.externalShopId}`);
  }
  const brand = search.brand === "" ? [] : [{ id: "BRAND", values: [{ name: search.brand }] }];
  const result = await requestJson(context, {
    schema: chartSearchSchema,
    path: `/catalog/charts/search?limit=${SEARCH_PAGE_SIZE}`,
    init: {
      method: "POST",
      accessToken: store.accessToken,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        domain_id: search.domainId,
        site_id: SITE_ID,
        seller_id: sellerId,
        attributes: [{ id: "GENDER", values: [{ name: search.gender }] }, ...brand],
      }),
    },
  });
  return result.charts;
}

/** One found chart, or null when Mercado Livre refuses to show it: the next one is tried. */
async function readChart(
  context: MercadoLivreContext,
  store: StoreCredentials,
  chartId: FoundChart["id"],
): Promise<Chart | null> {
  try {
    return await requestJson(context, {
      schema: chartSchema,
      path: `/catalog/charts/${encodeURIComponent(String(chartId))}`,
      init: { accessToken: store.accessToken },
    });
  } catch (error) {
    if (!isLookupRefusal(error)) {
      throw error;
    }
    logger.warn("mercado_livre.size_chart_read_refused", { chartId: String(chartId) });
    return null;
  }
}

async function firstMatchingRow(
  context: MercadoLivreContext,
  store: StoreCredentials,
  found: { charts: readonly FoundChart[]; size: string },
): Promise<{ attributes: SizeChartAttribute[]; exhausted: boolean }> {
  let exhausted = found.charts.length <= MAX_CHARTS_READ;
  for (const candidate of chartsToTry(found.charts)) {
    const chart = await readChart(context, store, candidate.id);
    if (chart === null) {
      exhausted = false;
      continue;
    }
    const rowId = matchingRowId(chart, found.size);
    if (rowId !== null) {
      logger.info("mercado_livre.size_chart_linked", {
        chartId: String(chart.id),
        chartType: candidate.type ?? "unknown",
      });
      return { attributes: chartAttributes(chart.id, rowId), exhausted };
    }
  }
  return { attributes: [], exhausted };
}

/**
 * The size chart attributes a fashion item goes out with: a chart of the seller's account (or
 * the brand's, or Mercado Livre's standard one) with a row of the item's size. None when the
 * category takes no chart or none of the account fits. The sheet does not tag SIZE_GRID_ID as
 * required, so the item still goes out without one: Mercado Livre judges it, and its refusal
 * reaches the reseller as SIZE_CHART_MISSING.
 */
export async function sizeChartAttributes(
  context: MercadoLivreContext,
  store: StoreCredentials,
  item: {
    categoryId: string;
    definitions: readonly FichaAttribute[];
    attributes: readonly { id: string; value_name: string }[];
    creation?: SizeChartCreationJournal | undefined;
  },
): Promise<SizeChartAttribute[]> {
  if (!usesSizeChart(item.definitions)) {
    return [];
  }
  const gender = valueOf(item.attributes, "GENDER");
  const size = valueOf(item.attributes, "SIZE");
  const domainId = await readChartDomain(context, store, item.categoryId);
  if (gender === "" || size === "" || domainId === null) {
    logger.info("mercado_livre.size_chart_not_searchable", {
      categoryId: item.categoryId,
      hasGender: gender !== "",
      hasSize: size !== "",
      hasDomain: domainId !== null,
    });
    return [];
  }
  let charts: FoundChart[];
  try {
    charts = await searchCharts(context, store, {
      domainId,
      gender,
      brand: valueOf(item.attributes, "BRAND"),
    });
  } catch (error) {
    if (!isLookupRefusal(error)) throw error;
    logger.warn("mercado_livre.size_chart_search_refused", { categoryId: item.categoryId });
    return [];
  }
  const found = await firstMatchingRow(context, store, { charts, size });
  if (found.attributes.length > 0) {
    return found.attributes;
  }
  logger.info("mercado_livre.size_chart_not_found", {
    categoryId: item.categoryId,
    chartsFound: charts.length,
  });
  const brand = valueOf(item.attributes, "BRAND");
  if (item.creation === undefined || brand === "" || !found.exhausted) {
    return [];
  }
  return createdChartAttributes(context, store, item.creation, {
    domainId,
    gender,
    brand,
    size,
    attributes: item.attributes,
  });
}

/**
 * The chart SellBridge creates in the seller's account from the standard measures, when none of
 * the account fits. Later items of the same domain, gender and brand find it through the search.
 * Nothing when Mercado Livre refuses the sheet or the chart, or asks for a measure the standard
 * tables lack: the item then goes out without a chart, as before.
 */
async function createdChartAttributes(
  context: MercadoLivreContext,
  store: StoreCredentials,
  journal: SizeChartCreationJournal,
  item: ChartItem,
): Promise<SizeChartAttribute[]> {
  try {
    const spec = await requestJson(context, {
      schema: chartSpecSchema,
      path: `/domains/${encodeURIComponent(`${SITE_ID}-${item.domainId}`)}/technical_specs?section=grids`,
      init: {
        method: "POST",
        accessToken: store.accessToken,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(chartSpecQuery(item)),
      },
    });
    const request = chartRequest(spec, item);
    if ("unsupported" in request) {
      logger.info("mercado_livre.size_chart_not_creatable", {
        domainId: item.domainId,
        missing: request.unsupported,
      });
      return [];
    }
    const chart = await coordinatedChart(context, store, journal, { request, item });
    if (chart === null) {
      throw chartAwaitingConfirmation();
    }
    const rowId = matchingRowId(chart, item.size);
    if (rowId === null) {
      logger.warn("mercado_livre.size_chart_created_without_row", { chartId: String(chart.id) });
      return [];
    }
    return chartAttributes(chart.id, rowId);
  } catch (error) {
    if (!isLookupRefusal(error)) throw error;
    logger.warn("mercado_livre.size_chart_creation_refused", {
      domainId: item.domainId,
      status: isAppError(error) ? error.details.status : undefined,
      reason: isAppError(error) ? error.message.slice(0, MAX_LOGGED_REASON_LENGTH) : undefined,
    });
    return [];
  }
}

function chartAttributes(chartId: Chart["id"], rowId: string): SizeChartAttribute[] {
  return [
    { id: "SIZE_GRID_ID", value_name: String(chartId) },
    { id: "SIZE_GRID_ROW_ID", value_name: rowId },
  ];
}

function chartAwaitingConfirmation(cause?: unknown) {
  return marketplaceError(
    "O Mercado Livre ainda não confirmou a tabela de medidas. Confira as tabelas da loja antes de tentar novamente.",
    { retryable: true, cause },
  );
}

/** The chart scope is shared by different listings, stores linked to the same account and retries. */
function chartCreationKey(sellerId: string, request: ChartRequest, item: ChartItem): string {
  const main = request.main_attribute.attributes[0]?.id;
  const selectors = request.attributes
    .map(
      ({ id, values }) =>
        [
          id,
          values.map(({ id: valueId, name }) => valueId ?? normalizedSize(name)).toSorted(),
        ] as const,
    )
    .toSorted(([left], [right]) => left.localeCompare(right, "en"));

  const sizes = request.rows
    .flatMap(({ attributes }) => attributes.filter(({ id }) => id === main))
    .flatMap(({ values }) => values.map(({ name }) => rowSize(name)))
    .toSorted();

  return createHash("sha256")
    .update(
      JSON.stringify([
        Number(sellerId),
        request.site_id,
        item.domainId,
        normalizedSize(item.gender),
        normalizedSize(item.brand),
        main,
        selectors,
        sizes,
      ]),
    )
    .digest("hex");
}

async function postSizeChart(
  context: MercadoLivreContext,
  store: StoreCredentials,
  request: ChartRequest,
): Promise<Chart> {
  return requestJson(context, {
    schema: chartSchema,
    path: "/catalog/charts",
    init: {
      method: "POST",
      accessToken: store.accessToken,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    },
  });
}

async function coordinatedChart(
  context: MercadoLivreContext,
  store: StoreCredentials,
  journal: SizeChartCreationJournal,
  input: { request: ChartRequest; item: ChartItem },
): Promise<Chart | null> {
  const { request, item } = input;
  const key = chartCreationKey(store.externalShopId, request, item);
  const reservation = await journal.reserve(key);

  if (reservation.state === "created") {
    return readChart(context, store, reservation.chartId);
  }
  if (reservation.state === "uncertain") {
    // The normal search above reconciles a matching chart as soon as Mercado Livre lists it.
    logger.warn("mercado_livre.size_chart_creation_unconfirmed", {
      domainId: item.domainId,
      reservationKey: key,
    });
    throw chartAwaitingConfirmation();
  }

  let chart: Chart;
  try {
    chart = await postSizeChart(context, store, request);
  } catch (error) {
    const status = isAppError(error) ? error.details.status : null;
    if (typeof status === "number" && DEFINITIVE_CREATION_REFUSALS.has(status)) {
      await journal.release(key);
      throw error;
    }
    logger.warn("mercado_livre.size_chart_creation_uncertain", {
      domainId: item.domainId,
      reservationKey: key,
    });
    throw chartAwaitingConfirmation(error);
  }

  await journal.complete(key, String(chart.id));
  logger.info("mercado_livre.size_chart_created", {
    chartId: String(chart.id),
    domainId: item.domainId,
  });
  return chart;
}
