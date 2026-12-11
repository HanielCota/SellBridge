import { toPaginated, type Pagination } from "@sellbridge/shared/schemas";
import { and, asc, countDistinct, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { productModels, supplierProducts, suppliers } from "../schema/index.ts";
import { availableStock } from "./sql/available-stock.ts";
import {
  productListable,
  publicSupplier,
  supplierOpenToResellers,
  supplierReceivingRuleMet,
} from "./sql/sellable.ts";

const choiceId = sql<string>`coalesce(${supplierProducts.modelId}, ${supplierProducts.id})`;
const choiceTitle = sql<string>`coalesce(${productModels.title}, ${supplierProducts.title})`;
const choiceDescription = sql<string>`coalesce(${productModels.description}, ${supplierProducts.description}, '')`;

function publicChoices(database: Database) {
  return database
    .select({
      id: choiceId,
      title: choiceTitle,
      hasVariations: sql<boolean>`${supplierProducts.modelId} is not null`,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .leftJoin(productModels, eq(productModels.id, supplierProducts.modelId));
}

function offeredBy(supplierId: string) {
  return and(
    eq(supplierProducts.supplierId, supplierId),
    publicSupplier(),
    supplierOpenToResellers(),
    supplierReceivingRuleMet(),
    productListable(),
  );
}

function readChoiceDetails(database: Database, supplierId: string, ids: string[]) {
  return database
    .select({
      choiceId,
      id: supplierProducts.id,
      sku: supplierProducts.sku,
      color: supplierProducts.color,
      size: supplierProducts.size,
      costCents: supplierProducts.costCents,
      suggestedPriceCents: supplierProducts.suggestedPriceCents,
      stock: availableStock,
      imageUrls: supplierProducts.imageUrls,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .where(and(offeredBy(supplierId), inArray(choiceId, ids)))
    .orderBy(asc(supplierProducts.title), asc(supplierProducts.id));
}

type Choice = Awaited<ReturnType<typeof publicChoices>>[number];
type ChoiceDetail = Awaited<ReturnType<typeof readChoiceDetails>>[number];

function presentChoice(choice: Choice, rows: ChoiceDetail[]) {
  const [first] = rows;

  if (!first) {
    return undefined;
  }

  const { sku, color, size, costCents, suggestedPriceCents, stock, imageUrls } = first;

  if (!choice.hasVariations) {
    return {
      ...choice,
      imageUrls,
      sku,
      color,
      size,
      costCents,
      suggestedPriceCents,
      stock,
      variations: [],
    };
  }

  return {
    ...choice,
    imageUrls: rows.find((row) => row.imageUrls.length > 0)?.imageUrls ?? [],
    sku: null,
    color: null,
    size: null,
    costCents: Math.min(...rows.map((row) => row.costCents)),
    suggestedPriceCents: null,
    stock: rows.reduce((sum, row) => sum + row.stock, 0),
    variations: rows.map((row) => ({ id: row.id, color: row.color, size: row.size })),
  };
}

export async function listDeveloperSupplierChoices(
  database: Database,
  supplierId: string,
  pagination: Pagination,
) {
  const condition = offeredBy(supplierId);
  const [[total], choices] = await Promise.all([
    database
      .select({ value: countDistinct(choiceId) })
      .from(supplierProducts)
      .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
      .where(condition),
    publicChoices(database)
      .where(condition)
      .groupBy(choiceId, choiceTitle, sql`${supplierProducts.modelId} is not null`)
      .orderBy(asc(choiceTitle), asc(choiceId))
      .offset((pagination.page - 1) * pagination.pageSize)
      .limit(pagination.pageSize),
  ]);
  const detailsByChoice = new Map<string, ChoiceDetail[]>();

  if (choices.length) {
    const details = await readChoiceDetails(
      database,
      supplierId,
      choices.map(({ id }) => id),
    );

    for (const row of details) {
      const group = detailsByChoice.get(row.choiceId) ?? [];
      group.push(row);
      detailsByChoice.set(row.choiceId, group);
    }
  }

  const items = choices
    .map((choice) => presentChoice(choice, detailsByChoice.get(choice.id) ?? []))
    .filter((choice) => choice !== undefined);
  return toPaginated(items, total?.value ?? 0, pagination);
}

export async function resolveDeveloperSupplierChoices(
  database: Database,
  supplierId: string,
  ids: string[],
) {
  if (!ids.length) {
    return [];
  }

  // Old selections saved a combination ID. Its model can still be offered after that row retires.
  const legacyRows = await database
    .select({ id: supplierProducts.id, modelId: supplierProducts.modelId })
    .from(supplierProducts)
    .where(and(eq(supplierProducts.supplierId, supplierId), inArray(supplierProducts.id, ids)));
  const legacyIds = new Map(legacyRows.map(({ id, modelId }) => [id, modelId ?? id]));
  const resolvedIds = ids.map((id) => legacyIds.get(id) ?? id);
  const choices = await database
    .select({
      id: choiceId,
      title: choiceTitle,
      description: choiceDescription,
      hasVariations: sql<boolean>`${supplierProducts.modelId} is not null`,
      suggestedPriceCents: sql<number | null>`max(${supplierProducts.suggestedPriceCents})`,
      /** Units still sellable across the model combinations. */
      stock: sql<number>`coalesce(sum(${availableStock}), 0)`.mapWith(Number),
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .leftJoin(productModels, eq(productModels.id, supplierProducts.modelId))
    .where(and(offeredBy(supplierId), inArray(choiceId, resolvedIds)))
    .groupBy(
      choiceId,
      choiceTitle,
      choiceDescription,
      sql`${supplierProducts.modelId} is not null`,
    );
  const byId = new Map(choices.map((choice) => [choice.id, choice]));
  return ids.flatMap((requestedId) => {
    const product = byId.get(legacyIds.get(requestedId) ?? requestedId);
    return product ? [{ requestedId, product }] : [];
  });
}

/** How many loose products an automatic setup reads to find the sizes and colours of one item. */
export const MAX_LOOSE_SETUP_CANDIDATES = 5000;

/**
 * The supplier's products outside any grid that a reseller may sell now, with what the grouping
 * suggestions read. A supplier that registered each size and colour as its own product is
 * grouped from these when a Loja Pronta store is set up.
 */
export async function listLooseSupplierProducts(database: Database, supplierId: string) {
  return database
    .select({
      id: supplierProducts.id,
      sku: supplierProducts.sku,
      title: supplierProducts.title,
      categoryId: supplierProducts.categoryId,
      stock: availableStock,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .where(and(offeredBy(supplierId), isNull(supplierProducts.modelId)))
    .orderBy(asc(supplierProducts.sku), asc(supplierProducts.id))
    .limit(MAX_LOOSE_SETUP_CANDIDATES);
}
