import { notFoundError } from "@sellbridge/shared/errors";
import {
  toPaginated,
  type Paginated,
  type Pagination,
  type ProductSort,
  type SellableProductSort,
} from "@sellbridge/shared/schemas";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";
import type { Database } from "../client.ts";
import {
  throwWhenProductStoreClosed,
  throwWhenSupplierStoreClosed,
} from "./catalog-closed-store.ts";
import { containsPattern, matchesEveryWord } from "./sql/search-pattern.ts";
import {
  categories,
  listings,
  listingTargets,
  productModels,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { heatWindowStart, recentUnitsSoldByProduct } from "./product-heat.ts";
import { availableStock } from "./sql/available-stock.ts";
import { productWeightGrams } from "./sql/product-weight.ts";
import {
  catalogVisibleTo,
  listableModelMembers,
  looseGroupCards,
  looseGroupIsModel,
  looseGroupMembers,
  productListable,
  productOfferedInCatalog,
  productOrGroupShownInCatalog,
  publicSupplier,
  supplierActiveForResellers,
  supplierFindable,
  supplierOpenToResellers,
  supplierReceivingRuleMet,
} from "./sql/sellable.ts";

export interface SupplierSummary {
  id: string;
  name: string;
  niche: string;
  description: string;
  state: string;
  city: string;
  logoUrl: string | null;
  productCount: number;
}

/** How many products of the supplier a reseller can sell. */
const listableProductCount = sql<number>`(select count(*) from ${supplierProducts} where ${and(
  eq(supplierProducts.supplierId, suppliers.id),
  productOfferedInCatalog(),
)})`.mapWith(Number);

export interface ListSuppliersFilters {
  search?: string | undefined;
  niche?: string | undefined;
}

/**
 * Every supplier a reseller can sell, for pickers and filters: active and with at least one
 * approved, active product. Staff screens list every active supplier with
 * `listAdminSupplierOptions` instead.
 */
export async function listActiveSuppliers(
  database: Database,
  filters: ListSuppliersFilters,
): Promise<SupplierSummary[]> {
  const conditions: SQL[] = [supplierFindable()];
  if (filters.niche) {
    conditions.push(eq(suppliers.niche, filters.niche));
  }
  if (filters.search) {
    conditions.push(ilike(suppliers.name, containsPattern(filters.search)));
  }
  return database
    .select({
      id: suppliers.id,
      name: suppliers.name,
      niche: suppliers.niche,
      description: suppliers.description,
      state: suppliers.state,
      city: suppliers.city,
      logoUrl: suppliers.logoUrl,
      productCount: listableProductCount,
    })
    .from(suppliers)
    .where(and(...conditions))
    .orderBy(asc(suppliers.name));
}

export interface SupplierDirectoryFilters extends ListSuppliersFilters {
  /** The supplier's state (UF), where it ships from. */
  state?: string | undefined;
  /** The supplier's city, matched ignoring case and accents. */
  city?: string | undefined;
}

/**
 * The search a reseller types is a niche or a product they want to sell: it matches the
 * supplier's name or niche, or the title of any of its active products.
 */
function nicheOrProductMatch(search: string): SQL | undefined {
  const onSupplier = matchesEveryWord(search, [suppliers.name, suppliers.niche]);
  const onProduct = matchesEveryWord(search, [supplierProducts.title]);
  if (!onSupplier || !onProduct) {
    return undefined;
  }
  return or(
    onSupplier,
    exists(
      sql`(select 1 from ${supplierProducts} where ${and(
        eq(supplierProducts.supplierId, suppliers.id),
        productOfferedInCatalog(),
        onProduct,
      )})`,
    ),
  );
}

function directoryConditions(filters: SupplierDirectoryFilters): SQL[] {
  const conditions: SQL[] = [supplierFindable()];
  if (filters.niche) {
    conditions.push(eq(suppliers.niche, filters.niche));
  }
  const searchCondition = filters.search ? nicheOrProductMatch(filters.search) : undefined;
  if (searchCondition) {
    conditions.push(searchCondition);
  }
  if (filters.state) {
    conditions.push(eq(suppliers.state, filters.state));
  }
  if (filters.city) {
    conditions.push(sql`sellbridge_fold(${suppliers.city}) = sellbridge_fold(${filters.city})`);
  }
  return conditions;
}

/** A state with findable suppliers, and the cities they are in, for the directory filters. */
export interface SupplierLocation {
  state: string;
  cities: string[];
}

export async function listSupplierLocations(database: Database): Promise<SupplierLocation[]> {
  const rows = await database
    .selectDistinct({ state: suppliers.state, city: suppliers.city })
    .from(suppliers)
    .where(supplierFindable())
    .orderBy(asc(suppliers.state), asc(suppliers.city));
  const byState = new Map<string, string[]>();
  for (const row of rows) {
    byState.set(row.state, [...(byState.get(row.state) ?? []), row.city]);
  }
  return [...byState].map(([state, cities]) => ({ state, cities }));
}

/** Every findable supplier, from anywhere in Brazil: any reseller sells any of them. */
export async function listSupplierDirectory(
  database: Database,
  filters: SupplierDirectoryFilters,
): Promise<SupplierSummary[]> {
  return database
    .select({
      id: suppliers.id,
      name: suppliers.name,
      niche: suppliers.niche,
      description: suppliers.description,
      state: suppliers.state,
      city: suppliers.city,
      logoUrl: suppliers.logoUrl,
      productCount: listableProductCount,
    })
    .from(suppliers)
    .where(and(...directoryConditions(filters)))
    .orderBy(asc(suppliers.name));
}

/** Niches of every findable supplier, for the shortcuts above the directory. */
export async function listActiveNiches(database: Database): Promise<string[]> {
  const rows = await database
    .selectDistinct({ niche: suppliers.niche })
    .from(suppliers)
    .where(supplierFindable())
    .orderBy(asc(suppliers.niche));
  return rows.map((row) => row.niche);
}

/** Any active supplier, to browse its catalog and sell it. */
export async function getDirectorySupplier(
  database: Database,
  supplierId: string,
): Promise<SupplierSummary> {
  const [supplier] = await database
    .select({
      id: suppliers.id,
      name: suppliers.name,
      niche: suppliers.niche,
      description: suppliers.description,
      state: suppliers.state,
      city: suppliers.city,
      logoUrl: suppliers.logoUrl,
      productCount: sql<number>`0`.mapWith(Number),
    })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.id, supplierId),
        supplierOpenToResellers(),
        supplierReceivingRuleMet(),
        publicSupplier(),
      ),
    )
    .limit(1);
  if (!supplier) {
    await throwWhenSupplierStoreClosed(database, supplierId);
    throw notFoundError(
      "Fornecedor não encontrado. Volte à lista de fornecedores e escolha outro.",
    );
  }
  return supplier;
}

/** Margin left by the suggested price; the marketplace fee is a flat rate, so it keeps the order. */
const suggestedMargin = sql`(${supplierProducts.suggestedPriceCents} - ${supplierProducts.costCents})::float / nullif(${supplierProducts.suggestedPriceCents}, 0)`;

/** The id breaks ties last, so equal titles or dates never repeat or skip items across pages. */
const PRODUCT_ORDER: Record<ProductSort, SQL[]> = {
  title: [asc(supplierProducts.title), asc(supplierProducts.id)],
  cost_asc: [
    asc(supplierProducts.costCents),
    asc(supplierProducts.title),
    asc(supplierProducts.id),
  ],
  cost_desc: [
    desc(supplierProducts.costCents),
    asc(supplierProducts.title),
    asc(supplierProducts.id),
  ],
  margin_desc: [sql`${suggestedMargin} desc nulls last`, asc(supplierProducts.id)],
  stock_desc: [desc(availableStock), asc(supplierProducts.title), asc(supplierProducts.id)],
  newest: [desc(supplierProducts.createdAt), asc(supplierProducts.id)],
};

export interface CatalogFilters {
  search?: string | undefined;
  categorySlug?: string | undefined;
  minCostCents?: number | undefined;
  maxCostCents?: number | undefined;
  inStockOnly?: boolean | undefined;
  sort: ProductSort;
}

export interface CatalogProduct {
  id: string;
  sku: string;
  title: string;
  description: string;
  costCents: number;
  suggestedPriceCents: number;
  stock: number;
  /** Last admin change of the product (its shelf count included); sales do not move it. */
  stockUpdatedAt: Date;
  imageUrl: string | null;
  categoryName: string | null;
  categorySlug: string | null;
}

function catalogConditions(supplierId: string, filters: CatalogFilters): SQL[] {
  const conditions: SQL[] = [
    eq(supplierProducts.supplierId, supplierId),
    productOfferedInCatalog(),
  ];
  conditions.push(
    exists(
      sql`(select 1 from ${suppliers} where ${and(eq(suppliers.id, supplierProducts.supplierId), supplierOpenToResellers(), supplierReceivingRuleMet(), publicSupplier())})`,
    ),
  );
  if (filters.search) {
    const searchCondition = matchesEveryWord(filters.search, [
      supplierProducts.title,
      supplierProducts.sku,
    ]);
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }
  if (filters.categorySlug) {
    conditions.push(eq(categories.slug, filters.categorySlug));
  }
  if (filters.minCostCents !== undefined) {
    conditions.push(gte(supplierProducts.costCents, filters.minCostCents));
  }
  if (filters.maxCostCents !== undefined) {
    conditions.push(lte(supplierProducts.costCents, filters.maxCostCents));
  }
  if (filters.inStockOnly) {
    conditions.push(gte(availableStock, 1));
  }
  return conditions;
}

export async function listCatalogProducts(
  database: Database,
  supplierId: string,
  filters: CatalogFilters,
  pagination: Pagination,
): Promise<Paginated<CatalogProduct>> {
  const where = and(...catalogConditions(supplierId, filters));
  // The count and the page are independent reads: run them together.
  const [[totalRow], rows] = await Promise.all([
    database
      .select({ total: count() })
      .from(supplierProducts)
      .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
      .where(where),
    database
      .select({
        id: supplierProducts.id,
        sku: supplierProducts.sku,
        title: supplierProducts.title,
        description: supplierProducts.description,
        costCents: supplierProducts.costCents,
        suggestedPriceCents: supplierProducts.suggestedPriceCents,
        stock: availableStock,
        stockUpdatedAt: supplierProducts.updatedAt,
        imageUrls: supplierProducts.imageUrls,
        categoryName: categories.name,
        categorySlug: categories.slug,
      })
      .from(supplierProducts)
      .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
      .where(where)
      .orderBy(...PRODUCT_ORDER[filters.sort])
      .limit(pagination.pageSize)
      .offset((pagination.page - 1) * pagination.pageSize),
  ]);

  const items = rows.map(({ imageUrls, ...row }) => ({
    ...row,
    imageUrl: imageUrls.at(0) ?? null,
  }));
  return toPaginated(items, totalRow?.total ?? 0, pagination);
}

export async function listSupplierCategories(
  database: Database,
  supplierId: string,
): Promise<{ name: string; slug: string }[]> {
  return database
    .selectDistinct({ name: categories.name, slug: categories.slug })
    .from(categories)
    .innerJoin(supplierProducts, eq(supplierProducts.categoryId, categories.id))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(
      and(
        eq(supplierProducts.supplierId, supplierId),
        productOfferedInCatalog(),
        supplierOpenToResellers(),
        supplierReceivingRuleMet(),
        publicSupplier(),
      ),
    )
    .orderBy(asc(categories.name));
}

/** Detail of an active product of an active supplier, the one a listing is created from. */
export async function getSellableCatalogProduct(
  database: Database,
  productId: string,
  tenantId?: string,
): Promise<
  CatalogProduct & {
    supplierId: string;
    supplierName: string;
    imageUrls: string[];
    catalogKind: "supplier" | "seller";
    /** Net weight from the NF-e data, in grams; null when the supplier gave none. */
    weightGrams: number | null;
  }
> {
  const [row] = await database
    .select({
      id: supplierProducts.id,
      sku: supplierProducts.sku,
      title: supplierProducts.title,
      description: supplierProducts.description,
      costCents: supplierProducts.costCents,
      suggestedPriceCents: supplierProducts.suggestedPriceCents,
      stock: availableStock,
      stockUpdatedAt: supplierProducts.updatedAt,
      imageUrls: supplierProducts.imageUrls,
      categoryName: categories.name,
      categorySlug: categories.slug,
      supplierId: suppliers.id,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      weightGrams: productWeightGrams,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
    .where(
      and(
        eq(supplierProducts.id, productId),
        productOfferedInCatalog(),
        supplierOpenToResellers(),
        supplierReceivingRuleMet(),
        catalogVisibleTo(tenantId),
      ),
    )
    .limit(1);
  if (row === undefined) {
    await throwWhenProductStoreClosed(database, productId, tenantId);
    throw notFoundError("Produto não encontrado no catálogo. Volte ao Catálogo e escolha outro.");
  }
  return { ...row, imageUrl: row.imageUrls.at(0) ?? null };
}

export interface SellableCatalogFilters {
  includeModels?: boolean;
  /**
   * Every listable colour and size of a grid on its own, not only through its model: tying a sale
   * to the exact combination it is needs them, while browsing and publishing go by model.
   */
  includeGridCombinations?: boolean;
  search?: string | undefined;
  categorySlug?: string | undefined;
  supplierId?: string | undefined;
  /** Only these suppliers' products; an empty list matches nothing. */
  supplierIds?: readonly string[] | undefined;
  /** The card product's own cost bounds, as the supplier page filters them. */
  minCostCents?: number | undefined;
  maxCostCents?: number | undefined;
  inStockOnly?: boolean | undefined;
  unpublishedOnly?: boolean | undefined;
  /**
   * The store whose listings make a product "published" for the flag and the unpublished filter;
   * absent, a listing in any of the tenant's stores counts (the public API has no store).
   */
  publishedInStoreId?: string | undefined;
  sort: SellableProductSort;
  /** End of the "Mais vendidos" sales window; defaults to the current time. */
  now?: Date | undefined;
}

export interface SellableCatalogProduct extends CatalogProduct {
  /** Older consumers may omit this field; an absent kind means a public supplier. */
  catalogKind?: "supplier" | "seller";
  supplierId: string;
  supplierName: string;
  /** Every picture of the product, the first one being `imageUrl`. */
  imageUrls: string[];
  /** The tenant already lists this product (in the chosen store, when one was given). */
  published: boolean;
  /**
   * Every publication of the product (in the chosen store, when one was given) was refused by
   * the marketplace: none is live, paused or still on its way. Optional for older consumers.
   */
  publishRefused?: boolean;
  /** Net weight from the NF-e data, in grams; null when the supplier gave none. */
  weightGrams: number | null;
  /** The grid this product belongs to, for the card that stands for it; null outside a grid. */
  model: CatalogModelSummary | null;
  /** The combination's colour and size in its grid; null outside a grid. */
  color: string | null;
  size: string | null;
  /**
   * The loose products this card stands for, when the catalogue joins them by name; null or
   * absent for a card of its own (reads other than the reseller catalogue never join).
   */
  looseGroup?: CatalogLooseGroupSummary | null;
}

/**
 * Loose products of one supplier that spell one model's colours and sizes ("Bolsa de mão - Bege",
 * "- Preto"), shown as one card (decision of 12/12/2026), counted over the listable ones.
 */
export interface CatalogLooseGroupSummary {
  /** Every member, the card's own product included; published together as one listing. */
  productIds: string[];
  /** The members' names, where the card reads the colours and sizes. */
  titles: string[];
  /** Units the reseller can sell, summed over the members. */
  stock: number;
  minCostCents: number;
  maxCostCents: number;
}

/** A colour and size grid as one catalogue card, counted over its listable combinations. */
export interface CatalogModelSummary {
  id: string;
  /** The model's name, without colour or size. */
  title: string;
  options: number;
  colors: number;
  sizes: number;
  /** Units the reseller can sell, summed over the combinations. */
  stock: number;
  minCostCents: number;
  maxCostCents: number;
  /** The model's own photos, for combinations without their own. */
  imageUrls: string[];
  /** The colours it comes in, in alphabetical order; empty for a grid of sizes only. */
  colorNames: string[];
}

const modelSummary = sql<CatalogModelSummary | null>`(case when ${supplierProducts.modelId} is null then null else (select json_build_object('id', ${supplierProducts.modelId}, 'title', (select model.title from ${productModels} model where model.id = ${supplierProducts.modelId}), 'options', count(*), 'colors', count(distinct member.color), 'sizes', count(distinct member.size), 'stock', coalesce(sum(greatest(member.stock - member.reserved_stock, 0)), 0), 'minCostCents', min(member.cost_cents), 'maxCostCents', max(member.cost_cents), 'colorNames', coalesce(json_agg(distinct member.color) filter (where member.color is not null), '[]'::json), 'imageUrls', (select model.image_urls from ${productModels} model where model.id = ${supplierProducts.modelId})) from ${listableModelMembers()}) end)`;

const looseGroupSummary = sql<CatalogLooseGroupSummary | null>`(case when ${supplierProducts.modelId} is null then (select case when count(*) < 2 or not (${looseGroupIsModel()}) then null else json_build_object('productIds', json_agg(member.id order by member.title, member.id), 'titles', json_agg(member.title order by member.title, member.id), 'stock', coalesce(sum(greatest(member.stock - member.reserved_stock, 0)), 0), 'minCostCents', min(member.cost_cents), 'maxCostCents', max(member.cost_cents)) end from ${looseGroupMembers()}) end)`;

/** The units of the card: the whole model's for a grid, the product's own otherwise. */
const cardStock = sql<number>`coalesce((select sum(greatest(member.stock - member.reserved_stock, 0)) from ${listableModelMembers()}), ${availableStock})`;

/** The card's products: every listable combination of its model, or the product itself. */
function cardProductIds(): SQL {
  return sql`(case when ${supplierProducts.modelId} is null then ${supplierProducts.id} = ${listings.supplierProductId} else ${listings.supplierProductId} in (select member.id from ${listableModelMembers()}) end)`;
}

/** False only for a listing whose every publication was ended: the product is free again. */
const listingStillOpen = sql`coalesce((select bool_or(${listingTargets.closedAt} is null) from ${listingTargets} where ${listingTargets.listingId} = ${listings.id}), true)`;

function isPublishedBy(tenantId: string, storeId: string | undefined): SQL {
  if (storeId === undefined) {
    return sql`exists (select 1 from ${listings} where ${listings.tenantId} = ${tenantId} and ${listingStillOpen} and ${cardProductIds()})`;
  }
  return sql`exists (select 1 from ${listingTargets} inner join ${listings} on ${listings.id} = ${listingTargets.listingId} where ${listingTargets.tenantId} = ${tenantId} and ${listingTargets.storeConnectionId} = ${storeId} and ${listingTargets.closedAt} is null and ${cardProductIds()})`;
}

/**
 * The card has publications and the marketplace refused every one: none is live, paused or still
 * on its way, so the catalog must not call it published.
 */
function isOnlyRefusedBy(tenantId: string, storeId: string | undefined): SQL {
  const inStore =
    storeId === undefined ? sql`true` : sql`${listingTargets.storeConnectionId} = ${storeId}`;
  const targetsOfCard = sql`from ${listingTargets} inner join ${listings} on ${listings.id} = ${listingTargets.listingId} where ${listingTargets.tenantId} = ${tenantId} and ${inStore} and ${listingTargets.closedAt} is null and ${cardProductIds()}`;
  return sql`(exists (select 1 ${targetsOfCard} and ${listingTargets.status} = 'error') and not exists (select 1 ${targetsOfCard} and ${listingTargets.status} <> 'error'))`;
}

/** Products a reseller picks one by one (cards hide a grid's other combinations). */
const OFFERED_ONE_BY_ONE: SQL = productOfferedInCatalog();

function sellableCatalogConditions(
  tenantId: string,
  filters: SellableCatalogFilters,
  offered: SQL = OFFERED_ONE_BY_ONE,
  supplierRule: SQL = supplierOpenToResellers(),
): SQL[] {
  const conditions: SQL[] = [
    offered,
    supplierRule,
    supplierReceivingRuleMet(),
    catalogVisibleTo(tenantId),
  ];
  if (filters.search) {
    const searchCondition = matchesEveryWord(filters.search, [
      supplierProducts.title,
      supplierProducts.sku,
      suppliers.name,
    ]);
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }
  if (filters.categorySlug) {
    conditions.push(eq(categories.slug, filters.categorySlug));
  }
  if (filters.supplierId !== undefined) {
    conditions.push(eq(suppliers.id, filters.supplierId));
  }
  if (filters.supplierIds !== undefined) {
    conditions.push(
      filters.supplierIds.length === 0
        ? sql`false`
        : inArray(suppliers.id, [...filters.supplierIds]),
    );
  }
  if (filters.minCostCents !== undefined) {
    conditions.push(gte(supplierProducts.costCents, filters.minCostCents));
  }
  if (filters.maxCostCents !== undefined) {
    conditions.push(lte(supplierProducts.costCents, filters.maxCostCents));
  }
  if (filters.inStockOnly) {
    conditions.push(gte(cardStock, 1));
  }
  if (filters.unpublishedOnly) {
    conditions.push(sql`not ${isPublishedBy(tenantId, filters.publishedInStoreId)}`);
  }
  return conditions;
}

/**
 * How a catalogue that joins loose colours and sizes (`looseGroupCards`) marks a card published:
 * once every member is listed. Absent, each product reads its own listings.
 */
interface LooseGroupColumns {
  published: SQL;
}

function selectSellableCatalog(
  database: Database,
  tenantId: string,
  publishedInStoreId: string | undefined,
  looseGroups?: LooseGroupColumns,
) {
  return database
    .select({
      id: supplierProducts.id,
      sku: supplierProducts.sku,
      title: supplierProducts.title,
      description: supplierProducts.description,
      costCents: supplierProducts.costCents,
      suggestedPriceCents: supplierProducts.suggestedPriceCents,
      stock: availableStock,
      stockUpdatedAt: supplierProducts.updatedAt,
      imageUrls: supplierProducts.imageUrls,
      categoryName: categories.name,
      categorySlug: categories.slug,
      supplierId: suppliers.id,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      weightGrams: productWeightGrams,
      model: modelSummary,
      color: supplierProducts.color,
      size: supplierProducts.size,
      looseGroup:
        looseGroups === undefined ? sql<CatalogLooseGroupSummary | null>`null` : looseGroupSummary,
      published: sql<boolean>`${looseGroups?.published ?? isPublishedBy(tenantId, publishedInStoreId)}`,
      publishRefused: sql<boolean>`${isOnlyRefusedBy(tenantId, publishedInStoreId)}`,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .leftJoin(categories, eq(categories.id, supplierProducts.categoryId));
}

/**
 * "Mais vendidos": most units sold in the heat window first, the badge's own count, summed once
 * for the page instead of once per product. The heat level only grows with the units, so equal
 * units are equally hot; the name breaks the tie, and products without sales follow, by name.
 */
function sortByBestSellers(
  query: ReturnType<typeof selectSellableCatalogPage>,
  database: Database,
  now: Date,
) {
  const recentSales = recentUnitsSoldByProduct(database, heatWindowStart(now));
  return query
    .leftJoin(recentSales, eq(recentSales.productId, supplierProducts.id))
    .orderBy(
      sql`coalesce(${recentSales.units}, 0) desc`,
      asc(supplierProducts.title),
      asc(supplierProducts.id),
    );
}

function selectSellableCatalogPage(
  database: Database,
  tenantId: string,
  publishedInStoreId: string | undefined,
  looseGroups: LooseGroupColumns | undefined,
) {
  return selectSellableCatalog(database, tenantId, publishedInStoreId, looseGroups).$dynamic();
}

function onePage<TQuery extends PgSelect>(
  query: TQuery,
  where: SQL | undefined,
  pagination: Pagination,
) {
  return query
    .where(where)
    .limit(pagination.pageSize)
    .offset((pagination.page - 1) * pagination.pageSize);
}

function listSellablePage(
  database: Database,
  tenantId: string,
  query: {
    where: SQL | undefined;
    sort: SellableProductSort;
    now: Date;
    publishedInStoreId: string | undefined;
    looseGroups: LooseGroupColumns | undefined;
  },
  pagination: Pagination,
) {
  const page = selectSellableCatalogPage(
    database,
    tenantId,
    query.publishedInStoreId,
    query.looseGroups,
  );
  if (query.sort === "best_sellers") {
    return onePage(sortByBestSellers(page, database, query.now), query.where, pagination);
  }
  return onePage(page.orderBy(...PRODUCT_ORDER[query.sort]), query.where, pagination);
}

/**
 * The catalogue's cards when grids are on: one card per model, and one per group of loose
 * colours and sizes of one model; a group is published once every member is listed.
 */
function catalogCards(
  tenantId: string,
  filters: SellableCatalogFilters,
): { offered: SQL; looseGroups: LooseGroupColumns } {
  const publishedOne = isPublishedBy(tenantId, filters.publishedInStoreId);
  const searched =
    filters.search === undefined
      ? undefined
      : matchesEveryWord(filters.search, [
          supplierProducts.title,
          supplierProducts.sku,
          suppliers.name,
        ]);
  const looseCards = looseGroupCards({ listed: publishedOne, preferred: searched ?? sql`false` });
  return {
    offered: productOrGroupShownInCatalog(looseCards),
    looseGroups: {
      published: sql`(case when ${supplierProducts.modelId} is null then ${supplierProducts.id} in (select cards.id from ${looseCards} cards where cards.group_listed) else ${publishedOne} end)`,
    },
  };
}

/** Every active product of every active supplier, in one list, marking what the tenant sells. */
export async function listSellableCatalog(
  database: Database,
  tenantId: string,
  filters: SellableCatalogFilters,
  pagination: Pagination,
): Promise<Paginated<SellableCatalogProduct>> {
  const cards = filters.includeModels === true ? catalogCards(tenantId, filters) : undefined;
  const where = and(
    ...sellableCatalogConditions(
      tenantId,
      { ...filters, unpublishedOnly: cards === undefined ? filters.unpublishedOnly : false },
      cards?.offered ??
        (filters.includeGridCombinations === true ? productListable() : OFFERED_ONE_BY_ONE),
    ),
    ...(cards !== undefined && filters.unpublishedOnly === true
      ? [sql`not ${cards.looseGroups.published}`]
      : []),
  );
  // The count and the page are independent reads: run them together.
  const [[totalRow], rows] = await Promise.all([
    database
      .select({ total: count() })
      .from(supplierProducts)
      .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
      .leftJoin(categories, eq(categories.id, supplierProducts.categoryId))
      .where(where),
    listSellablePage(
      database,
      tenantId,
      {
        where,
        sort: filters.sort,
        now: filters.now ?? new Date(),
        publishedInStoreId: filters.publishedInStoreId,
        looseGroups: cards?.looseGroups,
      },
      pagination,
    ),
  ]);
  const items = rows.map((row) => ({ ...row, imageUrl: row.imageUrls.at(0) ?? null }));
  return toPaginated(items, totalRow?.total ?? 0, pagination);
}

/** Categories with at least one active product of an active supplier. */
export async function listSellableCategories(
  database: Database,
  tenantId?: string,
): Promise<{ name: string; slug: string }[]> {
  return database
    .selectDistinct({ name: categories.name, slug: categories.slug })
    .from(categories)
    .innerJoin(supplierProducts, eq(supplierProducts.categoryId, categories.id))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(
      and(
        productOfferedInCatalog(),
        supplierOpenToResellers(),
        supplierReceivingRuleMet(),
        catalogVisibleTo(tenantId),
      ),
    )
    .orderBy(asc(categories.name));
}

/**
 * The requested products the tenant can sell; unknown or inactive ids are left out, and so are
 * the products of a supplier with the store closed unless `includeClosedStores` is set (tying an
 * order already received to its product, which the closing must not hold). A grid combination
 * comes only with `includeGridCombinations`.
 */
export async function getSellableProducts(
  database: Database,
  tenantId: string,
  productIds: readonly string[],
  options: { includeClosedStores?: boolean; includeGridCombinations?: boolean } = {},
): Promise<SellableCatalogProduct[]> {
  if (productIds.length === 0) {
    return [];
  }
  const supplierRule =
    options.includeClosedStores === true ? supplierActiveForResellers() : supplierOpenToResellers();
  const offered = options.includeGridCombinations === true ? productListable() : OFFERED_ONE_BY_ONE;
  const rows = await selectSellableCatalog(database, tenantId, undefined).where(
    and(
      ...sellableCatalogConditions(tenantId, { sort: "title" }, offered, supplierRule),
      inArray(supplierProducts.id, [...productIds]),
    ),
  );
  return rows.map((row) => ({ ...row, imageUrl: row.imageUrls.at(0) ?? null }));
}

/**
 * Every listable combination of the tenant's visible grids, by model; the model card publishes
 * them as one listing. Unknown models yield nothing.
 */
export async function getSellableModelMembers(
  database: Database,
  tenantId: string,
  modelIds: readonly string[],
): Promise<SellableCatalogProduct[]> {
  if (modelIds.length === 0) {
    return [];
  }
  return await selectGridCombinations(
    database,
    tenantId,
    inArray(supplierProducts.modelId, [...modelIds]),
  );
}

/**
 * The requested products that are listable combinations of a grid; `getSellableProducts` leaves
 * them out, since they are only published together, through their model.
 */
export async function getSellableCombinations(
  database: Database,
  tenantId: string,
  productIds: readonly string[],
): Promise<SellableCatalogProduct[]> {
  if (productIds.length === 0) {
    return [];
  }
  return await selectGridCombinations(
    database,
    tenantId,
    and(isNotNull(supplierProducts.modelId), inArray(supplierProducts.id, [...productIds])),
  );
}

async function selectGridCombinations(
  database: Database,
  tenantId: string,
  which: SQL | undefined,
): Promise<SellableCatalogProduct[]> {
  const rows = await selectSellableCatalog(database, tenantId, undefined)
    .where(and(...sellableCatalogConditions(tenantId, { sort: "title" }, productListable()), which))
    .orderBy(
      asc(supplierProducts.modelId),
      asc(supplierProducts.color),
      asc(supplierProducts.size),
      asc(supplierProducts.id),
    );
  return rows.map((row) => ({ ...row, imageUrl: row.imageUrls.at(0) ?? null }));
}

/**
 * The stores of the tenant that already carry a listing of each product, by product: the batch
 * leaves a product out only where it is already listed (decision of 02/12/2026), like publishing
 * one at a time and the grid do.
 */
export async function listStoresListingProducts(
  database: Database,
  tenantId: string,
  productIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  if (productIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .selectDistinct({
      productId: listings.supplierProductId,
      storeId: listingTargets.storeConnectionId,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listings.supplierProductId, [...productIds]),
        isNull(listingTargets.closedAt),
      ),
    );
  const byProduct = new Map<string, Set<string>>();
  for (const row of rows) {
    const stores = byProduct.get(row.productId) ?? new Set<string>();
    stores.add(row.storeId);
    byProduct.set(row.productId, stores);
  }
  return byProduct;
}

export function findSupplierNiche(database: Database, supplierId: string) {
  return database.query.suppliers.findFirst({
    where: (supplier) => eq(supplier.id, supplierId),
    columns: { niche: true },
  });
}
