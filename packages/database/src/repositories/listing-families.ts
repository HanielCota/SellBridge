import type { BillingRules } from "@sellbridge/shared/billing";
import { conflictError, notFoundError, validationError } from "@sellbridge/shared/errors";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import {
  listingFamilies,
  listings,
  listingTargets,
  productModelColors,
  productModels,
  productModelSizes,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import { assertBillingCapacity } from "./billing.ts";
import { throwWhenModelStoreClosed } from "./catalog-closed-store.ts";
import { removeClosedListings } from "./closed-listings.ts";
import { listingIdempotencyKey } from "./listings.ts";
import { assertPrivateProductPublication } from "./private-product-publication.ts";
import { availableStock } from "./sql/available-stock.ts";
import { productWeightGrams } from "./sql/product-weight.ts";
import {
  catalogVisibleTo,
  productListable,
  supplierOpenToResellers,
  supplierReceivingRuleMet,
} from "./sql/sellable.ts";

export interface SellableCombination {
  id: string;
  sku: string;
  title: string;
  color: string | null;
  size: string | null;
  costCents: number;
  suggestedPriceCents: number;
  /** Units the supplier can ship now (stock minus reservations). */
  stock: number;
  imageUrls: string[];
  /** Net weight from the NF-e data, in grams; null when the supplier gave none. */
  weightGrams: number | null;
}

export interface SellableProductModel {
  id: string;
  title: string;
  description: string;
  supplierId: string;
  supplierName: string;
  catalogKind: "supplier" | "seller";
  /** The combinations a reseller may sell, in the order the buyer sees them. */
  combinations: SellableCombination[];
}

/** The model's combinations a reseller may sell, colours then sizes in the supplier's order. */
async function sellableCombinationRows(database: Database, tenantId: string, modelId: string) {
  return database
    .select({
      combination: {
        id: supplierProducts.id,
        sku: supplierProducts.sku,
        title: supplierProducts.title,
        color: supplierProducts.color,
        size: supplierProducts.size,
        costCents: supplierProducts.costCents,
        suggestedPriceCents: supplierProducts.suggestedPriceCents,
        stock: availableStock,
        imageUrls: supplierProducts.imageUrls,
        weightGrams: productWeightGrams,
      },
      model: {
        id: productModels.id,
        title: productModels.title,
        description: productModels.description,
      },
      supplier: { id: suppliers.id, name: suppliers.name, catalogKind: suppliers.catalogKind },
    })
    .from(supplierProducts)
    .innerJoin(productModels, eq(productModels.id, supplierProducts.modelId))
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .leftJoin(
      productModelColors,
      and(
        eq(productModelColors.modelId, supplierProducts.modelId),
        eq(productModelColors.name, supplierProducts.color),
      ),
    )
    .leftJoin(
      productModelSizes,
      and(
        eq(productModelSizes.modelId, supplierProducts.modelId),
        eq(productModelSizes.name, supplierProducts.size),
      ),
    )
    .where(
      and(
        eq(supplierProducts.modelId, modelId),
        productListable(),
        supplierOpenToResellers(),
        supplierReceivingRuleMet(),
        catalogVisibleTo(tenantId),
      ),
    )
    .orderBy(
      sql`${productModelColors.position} asc nulls first`,
      sql`${productModelSizes.position} asc nulls first`,
      asc(supplierProducts.id),
    );
}

/**
 * A grid as the reseller may publish it: the model and its sellable combinations, colours and
 * sizes in the supplier's order. The same visibility rules as one catalog product apply.
 *
 * @throws AppError NOT_FOUND when the model is unknown, hidden from this tenant or has no
 *   combination on sale.
 */
export async function getSellableProductModel(
  database: Database,
  tenantId: string,
  modelId: string,
): Promise<SellableProductModel> {
  const rows = await sellableCombinationRows(database, tenantId, modelId);
  const [first] = rows;
  if (first === undefined) {
    await throwWhenModelStoreClosed(database, modelId, tenantId);
    throw notFoundError("Produto não encontrado no catálogo. Volte ao Catálogo e escolha outro.");
  }
  return {
    ...first.model,
    supplierId: first.supplier.id,
    supplierName: first.supplier.name,
    catalogKind: first.supplier.catalogKind,
    combinations: rows.map((row) => row.combination),
  };
}

export interface FamilyListingDraft {
  supplierProductId: string;
  title: string;
  description: string;
  priceCents: number;
  shopeeAttributeAnswers?: (typeof listings.$inferInsert)["shopeeAttributeAnswers"];
  useApprovedContent?: boolean;
  /** Out-of-stock or unselected combinations kept in the complete Shopee model. */
  shopeeOnly?: boolean;
  /** The colour and size the reseller confirmed, for a product she grouped herself. */
  color?: string | null;
  size?: string | null;
}

export interface NewListingFamilyInput {
  /**
   * The supplier grid; null for separate products the reseller grouped herself when publishing
   * (decision of 01/12/2026), each with the colour and size she confirmed.
   */
  modelId: string | null;
  /** Used only when the family is new: an existing family keeps the name its items carry. */
  familyName: string;
  listings: readonly FamilyListingDraft[];
  /** Plan limits to enforce; null where billing is off. */
  billing: BillingRules | null;
}

export interface SkippedCombination {
  supplierProductId: string;
  /** The stores where the combination already has a listing, so it stays out there. */
  storeNames: string[];
}

export interface CreatedListingFamily {
  familyId: string;
  targetIds: string[];
  /** Combinations that got a listing, with the stores they go to. */
  listed: { supplierProductId: string; listingId: string; storeConnectionIds: string[] }[];
  skipped: SkippedCombination[];
}

async function lockStores(
  transaction: Transaction,
  tenantId: string,
  storeConnectionIds: readonly string[],
) {
  return transaction
    .select({
      id: storeConnections.id,
      name: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
    })
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        inArray(storeConnections.id, [...storeConnectionIds]),
      ),
    )
    .orderBy(asc(storeConnections.id))
    .for("update");
}

/** Each combination's stores that already carry a listing of it, by combination. */
async function storesAlreadyListing(
  transaction: Transaction,
  tenantId: string,
  productIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const rows = await transaction
    .selectDistinct({
      productId: listings.supplierProductId,
      storeId: listingTargets.storeConnectionId,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .where(
      and(eq(listingTargets.tenantId, tenantId), inArray(listings.supplierProductId, productIds)),
    );
  const byProduct = new Map<string, Set<string>>();
  for (const row of rows) {
    const stores = byProduct.get(row.productId) ?? new Set<string>();
    stores.add(row.storeId);
    byProduct.set(row.productId, stores);
  }
  return byProduct;
}

/** Every draft must be a combination of the model; the model is held against separation. */
async function assertCombinationsOfModel(
  transaction: Transaction,
  modelId: string,
  productIds: readonly string[],
  includesShopee: boolean,
): Promise<void> {
  const [model] = await transaction
    .select({ id: productModels.id })
    .from(productModels)
    .where(eq(productModels.id, modelId))
    .for(includesShopee ? "share" : "key share");
  if (model === undefined) {
    throw notFoundError("Produto não encontrado no catálogo. Volte ao Catálogo e escolha outro.");
  }
  const combinations = await transaction
    .select({ id: supplierProducts.id })
    .from(supplierProducts)
    .where(
      and(
        eq(supplierProducts.modelId, modelId),
        inArray(supplierProducts.id, [...productIds]),
        includesShopee ? productListable() : undefined,
      ),
    );
  const selected = new Set(productIds);

  if (
    combinations.length !== productIds.length ||
    combinations.some(({ id }) => !selected.has(id))
  ) {
    throw validationError(
      "As variações do produto mudaram. Atualize a página e confira a seleção.",
    );
  }
}

/** A family for the products the reseller grouped herself: each publication starts its own. */
async function selectionFamily(
  transaction: Transaction,
  tenantId: string,
  familyName: string,
): Promise<string> {
  const [created] = await transaction
    .insert(listingFamilies)
    .values({ tenantId, modelId: null, name: familyName })
    .returning({ id: listingFamilies.id });
  if (created === undefined) {
    throw new Error("Listing family insert returned no row");
  }
  return created.id;
}

/** The tenant's family for the model, created on its first publication. */
async function familyFor(
  transaction: Transaction,
  tenantId: string,
  input: Pick<NewListingFamilyInput, "modelId" | "familyName">,
): Promise<string> {
  if (input.modelId === null) {
    return selectionFamily(transaction, tenantId, input.familyName);
  }
  const [created] = await transaction
    .insert(listingFamilies)
    .values({ tenantId, modelId: input.modelId, name: input.familyName })
    .onConflictDoNothing({ target: [listingFamilies.tenantId, listingFamilies.modelId] })
    .returning({ id: listingFamilies.id });
  if (created !== undefined) {
    return created.id;
  }
  const [existing] = await transaction
    .select({ id: listingFamilies.id })
    .from(listingFamilies)
    .where(and(eq(listingFamilies.tenantId, tenantId), eq(listingFamilies.modelId, input.modelId)));
  if (existing === undefined) {
    throw new Error(`Listing family of model ${input.modelId} vanished after its insert conflict`);
  }
  return existing.id;
}

/** A Shopee item with variations needs two models at least; one product goes out plain. */
const MIN_SHOPEE_GROUP_MODELS = 2;

interface PlannedListing {
  draft: FamilyListingDraft;
  storeConnectionIds: string[];
}

/**
 * Splits the drafts by store: a combination that already has a listing in a store stays out of
 * the grid there (decision of 18/11/2026: never two listings of one product in a store).
 */
function planFamilyListings(
  drafts: readonly FamilyListingDraft[],
  stores: readonly { id: string; name: string }[],
  alreadyListing: ReadonlyMap<string, ReadonlySet<string>>,
): { planned: PlannedListing[]; skipped: SkippedCombination[] } {
  const planned: PlannedListing[] = [];
  const skipped: SkippedCombination[] = [];
  for (const draft of drafts) {
    const listedIn = alreadyListing.get(draft.supplierProductId) ?? new Set<string>();
    const free = stores.filter((store) => !listedIn.has(store.id));
    const taken = stores.filter((store) => listedIn.has(store.id));
    if (taken.length > 0) {
      skipped.push({
        supplierProductId: draft.supplierProductId,
        storeNames: taken.map((store) => store.name),
      });
    }
    if (free.length > 0) {
      planned.push({ draft, storeConnectionIds: free.map((store) => store.id) });
    }
  }
  return { planned, skipped };
}

async function insertFamilyListing(
  transaction: Transaction,
  input: {
    tenantId: string;
    familyId: string;
    planned: PlannedListing;
    shopeeGroups: ReadonlyMap<string, string>;
  },
) {
  const { tenantId, familyId, planned, shopeeGroups } = input;
  const [listing] = await transaction
    .insert(listings)
    .values({
      supplierProductId: planned.draft.supplierProductId,
      title: planned.draft.title,
      description: planned.draft.description,
      priceCents: planned.draft.priceCents,
      shopeeAttributeAnswers: planned.draft.shopeeAttributeAnswers ?? null,
      useApprovedContent: planned.draft.useApprovedContent ?? false,
      tenantId,
      familyId,
      variantColor: planned.draft.color ?? null,
      variantSize: planned.draft.size ?? null,
    })
    .returning({ id: listings.id });
  if (listing === undefined) {
    throw conflictError("Não foi possível criar o anúncio");
  }
  const targets = await transaction
    .insert(listingTargets)
    .values(
      planned.storeConnectionIds.map((storeConnectionId) => ({
        tenantId,
        listingId: listing.id,
        storeConnectionId,
        idempotencyKey: listingIdempotencyKey(listing.id, storeConnectionId),
        coverTriesFrom: sql`now()`,
        shopeeGroupId: shopeeGroups.get(storeConnectionId) ?? null,
      })),
    )
    .returning({ id: listingTargets.id });
  return { listingId: listing.id, targetIds: targets.map((target) => target.id) };
}

async function assertNoShopeeListing(
  transaction: Transaction,
  tenantId: string,
  modelId: string,
  storeIds: string[],
) {
  if (storeIds.length === 0) {
    return;
  }

  const [existing] = await transaction
    .select({ id: listingTargets.id })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .leftJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.storeConnectionId, storeIds),
        isNull(listingTargets.closedAt),
        or(eq(listingFamilies.modelId, modelId), eq(supplierProducts.modelId, modelId)),
      ),
    )
    .limit(1);

  if (existing) {
    throw conflictError(
      "Este modelo já tem uma publicação em uma das lojas Shopee escolhidas. Confira em Publicações.",
    );
  }
}

interface StoreGridPlan {
  planned: PlannedListing[];
  skipped: SkippedCombination[];
  /** Plan slots the publication uses. */
  requested: number;
  /** The shared Shopee parent of each Shopee store that gets one grouped item. */
  shopeeGroups: Map<string, string>;
}

type LockedStore = Awaited<ReturnType<typeof lockStores>>[number];

async function lockChosenStores(
  transaction: Transaction,
  tenantId: string,
  storeConnectionIds: readonly string[],
): Promise<LockedStore[]> {
  const stores = await lockStores(transaction, tenantId, storeConnectionIds);
  if (stores.length !== new Set(storeConnectionIds).size) {
    throw notFoundError("Uma ou mais lojas escolhidas não estão mais disponíveis.");
  }
  return stores;
}

/**
 * The reseller's own selection must still be separate sellable products of one supplier: a grid
 * combination is published through its grid, and one listing never mixes suppliers.
 */
async function assertSelectionProducts(
  transaction: Transaction,
  productIds: readonly string[],
): Promise<void> {
  if (new Set(productIds).size !== productIds.length) {
    throw validationError(
      "Um produto aparece duas vezes na seleção. Deixe cada produto uma vez só e tente de novo.",
    );
  }
  const rows = await transaction
    .select({ id: supplierProducts.id, supplierId: supplierProducts.supplierId })
    .from(supplierProducts)
    .where(
      and(
        inArray(supplierProducts.id, [...productIds]),
        isNull(supplierProducts.modelId),
        productListable(),
      ),
    )
    .for("key share");
  if (rows.length !== new Set(productIds).size) {
    throw validationError(
      "Um dos produtos escolhidos não está mais à venda. Atualize a página e confira a seleção.",
    );
  }
  if (new Set(rows.map((row) => row.supplierId)).size > 1) {
    throw validationError(
      "Junte só produtos do mesmo fornecedor: cada fornecedor envia os próprios produtos.",
    );
  }
}

function mergeSkipped(skipped: readonly SkippedCombination[]): SkippedCombination[] {
  const byProduct = new Map<string, string[]>();
  for (const entry of skipped) {
    byProduct.set(entry.supplierProductId, [
      ...(byProduct.get(entry.supplierProductId) ?? []),
      ...entry.storeNames,
    ]);
  }
  return [...byProduct].map(([supplierProductId, storeNames]) => ({
    supplierProductId,
    storeNames,
  }));
}

/**
 * Products the reseller grouped herself. In each store a product that already has a listing
 * there stays out (decision of 18/11/2026) and the listings already published are not touched.
 * A Shopee store gets one grouped item, one plan slot, when two or more products are left for
 * it; a lone product left goes out as a plain listing.
 */
async function planSelectionGrid(
  transaction: Transaction,
  tenantId: string,
  input: NewListingFamilyInput,
  storeConnectionIds: readonly string[],
): Promise<StoreGridPlan> {
  const stores = await lockChosenStores(transaction, tenantId, storeConnectionIds);
  const productIds = input.listings.map(({ supplierProductId }) => supplierProductId);
  await assertSelectionProducts(transaction, productIds);
  await removeClosedListings(transaction, tenantId, productIds, storeConnectionIds);
  const { planned: byStore, skipped } = planFamilyListings(
    input.listings,
    stores,
    await storesAlreadyListing(transaction, tenantId, productIds),
  );
  const shopeeStoreIds = new Set(
    stores.filter(({ marketplace }) => marketplace === "shopee").map(({ id }) => id),
  );
  const freeProductsByShopeeStore = new Map<string, number>();
  for (const item of byStore) {
    for (const storeId of item.storeConnectionIds.filter((id) => shopeeStoreIds.has(id))) {
      freeProductsByShopeeStore.set(storeId, (freeProductsByShopeeStore.get(storeId) ?? 0) + 1);
    }
  }
  const groupedShopeeStores = [...freeProductsByShopeeStore]
    .filter(([, count]) => count >= MIN_SHOPEE_GROUP_MODELS)
    .map(([storeId]) => storeId);
  const targets = byStore.reduce((total, item) => total + item.storeConnectionIds.length, 0);
  const groupedTargets = groupedShopeeStores.reduce(
    (total, storeId) => total + (freeProductsByShopeeStore.get(storeId) ?? 0),
    0,
  );
  return {
    planned: byStore,
    skipped: mergeSkipped(skipped),
    requested: targets - groupedTargets + groupedShopeeStores.length,
    shopeeGroups: new Map(groupedShopeeStores.map((id) => [id, randomUUID()])),
  };
}

async function planStoreGrid(
  transaction: Transaction,
  tenantId: string,
  input: NewListingFamilyInput,
  storeConnectionIds: readonly string[],
): Promise<StoreGridPlan> {
  if (input.modelId === null) {
    return planSelectionGrid(transaction, tenantId, input, storeConnectionIds);
  }
  return planModelGrid(
    transaction,
    tenantId,
    { ...input, modelId: input.modelId },
    storeConnectionIds,
  );
}

async function planModelGrid(
  transaction: Transaction,
  tenantId: string,
  input: NewListingFamilyInput & { modelId: string },
  storeConnectionIds: readonly string[],
): Promise<StoreGridPlan> {
  const stores = await lockChosenStores(transaction, tenantId, storeConnectionIds);
  const shopeeIds = stores
    .filter(({ marketplace }) => marketplace === "shopee")
    .map(({ id }) => id);
  const otherStores = stores.filter(({ marketplace }) => marketplace !== "shopee");
  const productIds = input.listings.map(({ supplierProductId }) => supplierProductId);
  await removeClosedListings(transaction, tenantId, productIds, storeConnectionIds);
  await assertNoShopeeListing(transaction, tenantId, input.modelId, shopeeIds);
  await assertCombinationsOfModel(transaction, input.modelId, productIds, shopeeIds.length > 0);

  const { planned: otherListings, skipped } = planFamilyListings(
    input.listings.filter((draft) => !draft.shopeeOnly),
    otherStores,
    await storesAlreadyListing(transaction, tenantId, productIds),
  );
  const otherStoreIds = new Map(
    otherListings.map((item) => [item.draft.supplierProductId, item.storeConnectionIds]),
  );
  const planned = input.listings.flatMap((draft) => {
    const storeIds = [...(otherStoreIds.get(draft.supplierProductId) ?? []), ...shopeeIds];
    return storeIds.length ? [{ draft, storeConnectionIds: storeIds }] : [];
  });
  const requested =
    shopeeIds.length +
    otherListings.reduce((total, item) => total + item.storeConnectionIds.length, 0);
  return {
    planned,
    skipped,
    requested,
    shopeeGroups: new Map(shopeeIds.map((id) => [id, randomUUID()])),
  };
}

/**
 * Saves one target per combination to keep stock and order routing. On Shopee all the store's
 * targets share a parent and one plan slot. Other stores keep their per-combination behavior.
 */
export async function createListingFamilyWithListings(
  database: DatabaseExecutor,
  tenantId: string,
  input: NewListingFamilyInput,
  storeConnectionIds: readonly string[],
): Promise<CreatedListingFamily> {
  if (storeConnectionIds.length === 0) {
    throw validationError("Escolha ao menos uma loja de destino");
  }

  if (input.listings.length === 0) {
    throw validationError("Escolha ao menos uma cor ou tamanho para publicar");
  }

  return database.transaction(async (transaction) => {
    const { planned, skipped, requested, shopeeGroups } = await planStoreGrid(
      transaction,
      tenantId,
      input,
      storeConnectionIds,
    );
    if (planned.length === 0) {
      throw conflictError(
        "Todas as cores e tamanhos escolhidos já estão publicados nessas lojas. Veja em Publicações.",
      );
    }
    for (const { draft, storeConnectionIds: storeIds } of planned) {
      await assertPrivateProductPublication(
        transaction,
        tenantId,
        draft.supplierProductId,
        storeIds,
      );
    }

    if (input.billing !== null) {
      await assertBillingCapacity(transaction, {
        tenantId,
        rules: input.billing,
        resource: "listings",
        requested,
      });
    }
    const familyId = await familyFor(transaction, tenantId, input);
    const listed: CreatedListingFamily["listed"] = [];
    const targetIds: string[] = [];
    for (const item of planned) {
      const created = await insertFamilyListing(transaction, {
        tenantId,
        familyId,
        planned: item,
        shopeeGroups,
      });
      listed.push({
        supplierProductId: item.draft.supplierProductId,
        listingId: created.listingId,
        storeConnectionIds: item.storeConnectionIds,
      });
      targetIds.push(...created.targetIds);
    }
    return { familyId, targetIds, listed, skipped };
  });
}

/** Whether any reseller sells the grid as a family of its own (it can no longer be separated). */
export async function modelHasListingFamily(
  executor: DatabaseExecutor,
  modelId: string,
): Promise<boolean> {
  const [family] = await executor
    .select({ id: listingFamilies.id })
    .from(listingFamilies)
    .where(eq(listingFamilies.modelId, modelId))
    .limit(1);
  return family !== undefined;
}
