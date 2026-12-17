import { and, eq, inArray, isNull, like, or } from "drizzle-orm";
import type { Database } from "../client.ts";
import { marketplaceListingLinks, storeConnections, supplierProducts } from "../schema/index.ts";
import { adIdOf, matchAdVariant, variationOf } from "./ad-variant-match.ts";

export interface SoldAdSize {
  readonly externalListingId: string;
  readonly title: string;
}

export interface AdSizeProduct {
  readonly supplierProductId: string;
  readonly costCents: number;
}

interface LinkedModel {
  readonly modelId: string;
  readonly supplierId: string;
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** The one catalog model and supplier each ad's linked sizes point to; an ad split across models is left out. */
async function linkedModelsOfAds(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  adIds: readonly string[],
): Promise<Map<string, LinkedModel>> {
  const rows = await database
    .select({
      externalListingId: marketplaceListingLinks.externalListingId,
      modelId: supplierProducts.modelId,
      supplierId: supplierProducts.supplierId,
    })
    .from(marketplaceListingLinks)
    .innerJoin(supplierProducts, eq(supplierProducts.id, marketplaceListingLinks.supplierProductId))
    .innerJoin(
      storeConnections,
      and(
        eq(storeConnections.id, marketplaceListingLinks.storeConnectionId),
        eq(storeConnections.marketplace, "shopee"),
      ),
    )
    .where(
      and(
        eq(marketplaceListingLinks.tenantId, tenantId),
        eq(marketplaceListingLinks.storeConnectionId, storeConnectionId),
        or(
          ...adIds.map((adId) =>
            like(marketplaceListingLinks.externalListingId, `${escapeLike(adId)}:%`),
          ),
        ),
      ),
    );
  const ambiguous = new Set<string>();
  const models = new Map<string, LinkedModel>();
  for (const row of rows) {
    const adId = adIdOf(row.externalListingId);
    if (adId === null) {
      continue;
    }
    const previous = models.get(adId);
    if (
      row.modelId === null ||
      (previous !== undefined &&
        (previous.modelId !== row.modelId || previous.supplierId !== row.supplierId))
    ) {
      ambiguous.add(adId);
      continue;
    }
    models.set(adId, { modelId: row.modelId, supplierId: row.supplierId });
  }
  for (const adId of ambiguous) {
    models.delete(adId);
  }
  return models;
}

async function variantsOfModels(database: Database, models: readonly LinkedModel[]) {
  return database
    .select({
      id: supplierProducts.id,
      modelId: supplierProducts.modelId,
      supplierId: supplierProducts.supplierId,
      color: supplierProducts.color,
      size: supplierProducts.size,
      costCents: supplierProducts.costCents,
    })
    .from(supplierProducts)
    .where(
      and(
        inArray(
          supplierProducts.modelId,
          models.map((model) => model.modelId),
        ),
        eq(supplierProducts.active, true),
        isNull(supplierProducts.removedAt),
      ),
    );
}

type ModelVariant = Awaited<ReturnType<typeof variantsOfModels>>[number];

function groupByModel(variants: readonly ModelVariant[]): Map<string, ModelVariant[]> {
  const grouped = new Map<string, ModelVariant[]>();
  for (const variant of variants) {
    const key = `${variant.modelId}|${variant.supplierId}`;
    const group = grouped.get(key);
    if (group === undefined) {
      grouped.set(key, [variant]);
      continue;
    }
    group.push(variant);
  }
  return grouped;
}

/**
 * Sizes sold for the first time from an ad whose other sizes are already tied to a catalog
 * model: each takes the combination of that model whose colour and size fit the sold variation,
 * so the reseller ties an ad once and its other sizes arrive tied too. A size with no single fit
 * is left out and waits for the reseller, as before.
 */
export async function resolveSizesOfLinkedAds(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  sold: readonly SoldAdSize[],
): Promise<Map<string, AdSizeProduct>> {
  const candidates = sold.filter(
    (item) => adIdOf(item.externalListingId) !== null && variationOf(item.title) !== "",
  );
  if (candidates.length === 0) {
    return new Map();
  }
  const adIds = [...new Set(candidates.map((item) => adIdOf(item.externalListingId) ?? ""))];
  const models = await linkedModelsOfAds(database, tenantId, storeConnectionId, adIds);
  if (models.size === 0) {
    return new Map();
  }
  const variants = groupByModel(await variantsOfModels(database, [...models.values()]));
  const resolved = new Map<string, AdSizeProduct>();
  for (const item of candidates) {
    const model = models.get(adIdOf(item.externalListingId) ?? "");
    if (model === undefined) {
      continue;
    }
    const ofModel = variants.get(`${model.modelId}|${model.supplierId}`) ?? [];
    const match = matchAdVariant(variationOf(item.title), ofModel);
    const product = ofModel.find((variant) => variant.id === match?.id);
    if (product === undefined) {
      continue;
    }
    resolved.set(item.externalListingId, {
      supplierProductId: product.id,
      costCents: product.costCents,
    });
  }
  return resolved;
}
