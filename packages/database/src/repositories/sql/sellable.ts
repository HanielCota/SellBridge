import { sql, type SQL } from "drizzle-orm";
import {
  listings,
  platformSettings,
  supplierPaymentAccounts,
  supplierProducts,
  suppliers,
} from "../../schema/index.ts";

/** Public supplier reads must never expose a seller's private inventory source. */
export function publicSupplier(): SQL {
  return sql`${suppliers.catalogKind} = 'supplier'`;
}

/**
 * The supplier can be paid through SellBridge: its Asaas account is approved and protected
 * (`isAsaasUsable` in the web app reads the same row). Needs `suppliers` in the FROM clause.
 */
export function receivingAccountApproved(): SQL {
  return sql`exists (select 1 from ${supplierPaymentAccounts} where ${supplierPaymentAccounts.supplierId} = ${suppliers.id} and ${supplierPaymentAccounts.provider} = 'asaas' and ${supplierPaymentAccounts.status} = 'connected' and ${supplierPaymentAccounts.reviewStatus} = 'approved')`;
}

/** The admin turned on "Exigir conta de recebimento para vender". */
export function receivingAccountRequired(): SQL {
  return sql`exists (select 1 from ${platformSettings} where ${platformSettings.id} = 1 and ${platformSettings.requireReceivingAccountSince} is not null)`;
}

/**
 * A public supplier sells only with an approved receiving account while the admin requires one;
 * a seller's own catalog never needs it. Needs `suppliers` in the FROM clause.
 */
export function supplierReceivingRuleMet(): SQL {
  return sql`(${suppliers.catalogKind} <> 'supplier' or not ${receivingAccountRequired()} or ${receivingAccountApproved()})`;
}

/** An authenticated tenant may also read its own private catalog, never another seller's. */
export function catalogVisibleTo(tenantId?: string): SQL {
  if (tenantId === undefined) return publicSupplier();
  return sql`(${publicSupplier()} or (${suppliers.catalogKind} = 'seller' and ${suppliers.ownerTenantId} = ${tenantId}))`;
}

/**
 * A product resellers may see, list and publish: active and approved by the platform. Drafts,
 * products under review and rejected ones from the supplier panel stay out (migration 0039).
 * Needs `supplier_products` in the FROM clause.
 */
export function productListable(): SQL {
  return sql`(${supplierProducts.active} and ${supplierProducts.reviewStatus} = 'approved')`;
}

/**
 * `productListable` for what a reseller browses, picks and publishes: a combination of a colour
 * and size grid is offered through its model, never on its own (decision of 19/11/2026). Live
 * listings keep `productListable`, so a product grouped later keeps selling where it is listed.
 * Needs `supplier_products` in the FROM clause.
 */
export function productOfferedInCatalog(): SQL {
  return sql`(${productListable()} and ${supplierProducts.modelId} is null)`;
}

/**
 * The combination whose card stands for its whole model in the catalogue: the cheapest listable
 * combination in stock (its photo and price lead the card), the cheapest one when none is. Null for a product outside a grid. Needs `supplier_products` in the FROM
 * clause.
 */
function modelCardProductId(): SQL {
  return sql`(select card.id from ${supplierProducts} card where card.model_id = ${supplierProducts.modelId} and card.active and card.review_status = 'approved' order by (card.stock - card.reserved_stock > 0) desc, card.cost_cents, card.id limit 1)`;
}

/**
 * `productOfferedInCatalog` for the catalogue's cards: a grid shows once, as one card for the
 * whole model, so the reseller publishes every colour and size in one listing (decision of
 * 07/12/2026). Picking, publishing alone and selling by hand keep `productOfferedInCatalog`.
 * Needs `supplier_products` in the FROM clause.
 */
export function productOrModelShownInCatalog(): SQL {
  return sql`(${productListable()} and (${supplierProducts.modelId} is null or ${supplierProducts.id} = ${modelCardProductId()}))`;
}

/**
 * `productOrModelShownInCatalog` with the loose colours and sizes of one model joined too: a
 * loose product shows only when it is its group's card (`looseGroupCards`).
 */
export function productOrGroupShownInCatalog(looseCards: SQL): SQL {
  return sql`(${productListable()} and (case when ${supplierProducts.modelId} is null then ${supplierProducts.id} in (select cards.id from ${looseCards} cards) else ${supplierProducts.id} = ${modelCardProductId()} end))`;
}

/** Bling's variation names: "BABUCHE NUVEM Cor:MARINHO;Tamanho:33/34" (`readGroupedTitle`). */
const BLING_OPTIONS_PATTERN = String.raw`(^|\s)(cor|tamanho|numera[cç][aã]o)\s*:`;
const BLING_OPTIONS_TAIL_PATTERN = String.raw`\s*(^|\s)(cor|tamanho|numera[cç][aã]o)\s*:.*$`;
/** Everything before the last " - ": "Bolsa de mão - Bege" is the "Bolsa de mão" model. */
const BEFORE_LAST_SEPARATOR_PATTERN = "^(.*) - .*$";
const FIRST_CAPTURE = String.raw`\1`;

/**
 * The model name a loose product's title spells, lowercased: the SQL twin of `readGroupedTitle`'s
 * base name ("Bolsa de mão - Bege", "Babuche Cor:Marinho;Tamanho:33"). Null when the title has
 * neither format, so the product keeps a card of its own.
 */
export function looseGroupName(title: SQL): SQL {
  return sql`(case when ${title} ~* ${BLING_OPTIONS_PATTERN} then nullif(lower(trim(regexp_replace(${title}, ${BLING_OPTIONS_TAIL_PATTERN}, '', 'i'))), '') when strpos(${title}, ' - ') > 0 then nullif(lower(trim(regexp_replace(${title}, ${BEFORE_LAST_SEPARATOR_PATTERN}, ${FIRST_CAPTURE}))), '') end)`;
}

const SPACES_PATTERN = String.raw`\s+`;

/**
 * The whole title, spaced and cased alike: two members of one group with the same one are the
 * same colour and size twice, which is two products rather than one model's options.
 */
function looseOptionTitle(title: SQL): SQL {
  return sql`lower(trim(regexp_replace(${title}, ${SPACES_PATTERN}, ' ', 'g')))`;
}

/**
 * The loose products of the row's group: same supplier, category and model name, listable and
 * outside any grid. Needs `supplier_products` in the FROM clause; the members are aliased `member`.
 */
export function looseGroupMembers(): SQL {
  return sql`${supplierProducts} member where member.supplier_id = ${supplierProducts.supplierId} and member.model_id is null and member.active and member.review_status = 'approved' and member.category_id is not distinct from ${supplierProducts.categoryId} and ${looseGroupName(sql`member.title`)} = ${looseGroupName(sql`${supplierProducts.title}`)}`;
}

/** A group whose members repeat a colour and size is no model: each member keeps its own card. */
export function looseGroupIsModel(): SQL {
  return sql`count(*) = count(distinct ${looseOptionTitle(sql`member.title`)})`;
}

/**
 * The card of each loose group (decision of 12/12/2026): the colours and sizes a supplier
 * registered as separate products ("Bolsa de mão - Bege", "- Preto") show as one card, like a
 * grid. The card is the member that matches `preferred` (the search), then the cheapest in stock.
 * `group_listed` is true when every member is listed (`listed`, read per member). A product
 * without a group name, or in a group repeating a colour and size, is its own card. Uncorrelated,
 * so Postgres runs it once per query.
 */
export function looseGroupCards(input: { listed: SQL; preferred: SQL }): SQL {
  const rows = sql`select ${supplierProducts.id} as id, ${supplierProducts.supplierId} as supplier_id, ${supplierProducts.categoryId} as category_id, ${looseGroupName(sql`${supplierProducts.title}`)} as group_name, (${input.listed}) as listed, (${input.preferred}) as preferred, (${supplierProducts.stock} - ${supplierProducts.reservedStock} > 0) as in_stock, ${supplierProducts.costCents} as cost_cents, count(*) over (partition by ${supplierProducts.supplierId}, ${supplierProducts.categoryId}, ${looseGroupName(sql`${supplierProducts.title}`)}, ${looseOptionTitle(sql`${supplierProducts.title}`)}) as same_option from ${supplierProducts} inner join ${suppliers} on ${suppliers.id} = ${supplierProducts.supplierId} where ${productOfferedInCatalog()}`;
  const keyed = sql`select loose_rows.*, case when loose_rows.group_name is null or max(loose_rows.same_option) over (partition by loose_rows.supplier_id, loose_rows.category_id, loose_rows.group_name) > 1 then loose_rows.id::text else loose_rows.group_name end as card_key from (${rows}) loose_rows`;
  const ranked = sql`select keyed.id, bool_and(keyed.listed) over card as group_listed, row_number() over (card order by keyed.preferred desc, keyed.in_stock desc, keyed.cost_cents, keyed.id) as position from (${keyed}) keyed window card as (partition by keyed.supplier_id, keyed.category_id, keyed.card_key)`;
  return sql`(select ranked.id, ranked.group_listed from (${ranked}) ranked where ranked.position = 1)`;
}

/**
 * The listable combinations of the model of the row's product, for the model card's figures.
 * Needs `supplier_products` in the FROM clause; the members are aliased `member`.
 */
export function listableModelMembers(): SQL {
  return sql`${supplierProducts} member where member.model_id = ${supplierProducts.modelId} and member.active and member.review_status = 'approved'`;
}

/** `productListable` as a column, for `CatalogAvailability.productActive`. */
export function productListableColumn(): SQL<boolean> {
  return sql<boolean>`${productListable()}`.mapWith(Boolean);
}

/**
 * A supplier switched on by the team and approved. A supplier who signed up alone stays hidden
 * while its approval is pending or refused (supplier_approvals). Choosing a supplier for a store
 * reads this alone: a closed store is a pause, not a reason to pick another supplier. Needs
 * `suppliers` in the FROM clause.
 */
export function supplierActiveForResellers(): SQL {
  return sql`(${suppliers.active} and ${suppliers.approvalStatus} = 'approved')`;
}

/**
 * A supplier whose products resellers may browse and publish: active, approved and with the
 * store open. While the supplier keeps the store closed its products leave the catalogue and no
 * new publication starts (decision of 07/12/2026); reopening brings them back by itself. Needs
 * `suppliers` in the FROM clause.
 */
export function supplierOpenToResellers(): SQL {
  return sql`(${supplierActiveForResellers()} and ${supplierOpen()})`;
}

/** The supplier keeps the store open for sales. Needs `suppliers` in the FROM clause. */
function supplierOpen(): SQL {
  return sql`(${suppliers.salesClosedAt} is null)`;
}

/** `supplierOpen` as a column, for `CatalogAvailability.supplierOpen`. */
export function supplierOpenColumn(): SQL<boolean> {
  return sql<boolean>`${supplierOpen()}`.mapWith(Boolean);
}

/**
 * Mirrors `unavailableReason` (shared/domain/catalog-availability.ts) being null: a listable
 * product of an active supplier whose store is open. Where the reseller lives plays no part.
 * Needs `supplier_products` and `suppliers` in the FROM clause.
 */
export function sellableOnMarketplace(): SQL {
  return sql`(${sellableBySupplier()} and ${supplierOpen()})`;
}

/**
 * `sellableOnMarketplace` without the store check: a listable product of an active supplier.
 * A closed store only holds the stock at zero, so a publication that finishes meanwhile still
 * goes live and gets its stock back when the store opens. Needs `supplier_products` and
 * `suppliers` in the FROM clause.
 */
export function sellableBySupplier(): SQL {
  return sql`(${productListable()} and ${supplierActiveForResellers()})`;
}

/**
 * The listing's price still pays the supplier's current cost. Needs `listings` and
 * `supplier_products` in the FROM clause.
 */
function listingCoversCost(): SQL {
  return sql`(${listings.priceCents} > ${supplierProducts.costCents})`;
}

/** `listingCoversCost` as a column, for `CatalogAvailability.priceCoversCost`. */
export function listingCoversCostColumn(): SQL<boolean> {
  return sql<boolean>`${listingCoversCost()}`.mapWith(Boolean);
}

/**
 * Mirrors `unavailableReason` being null for a live listing: a sellable product whose cost the
 * listing's price still covers. Stock synced to the marketplace drops to zero otherwise, which
 * is how a listing pauses there. Needs `listings`, `supplier_products` and `suppliers`.
 */
export function listingSellable(): SQL {
  return sql`(${sellableOnMarketplace()} and ${listingCoversCost()})`;
}

/**
 * A supplier resellers may find: active, paid through SellBridge when the admin requires it,
 * with at least one listable product. Suppliers who sign
 * up on their own start empty, and an empty catalog is noise in every reseller picker. Needs
 * `suppliers` in the FROM clause.
 */
export function supplierFindable(): SQL {
  return sql`(${publicSupplier()} and ${supplierOpenToResellers()} and ${supplierReceivingRuleMet()} and exists (select 1 from ${supplierProducts} where ${supplierProducts.supplierId} = ${suppliers.id} and ${productOfferedInCatalog()}))`;
}

/**
 * `listingSellable` for a query that only has `listings` in the FROM clause: the status tabs
 * count a listing the rule stops as paused, the word its card shows, not as live.
 */
export function listingSellableByProduct(): SQL {
  return sql`exists (select 1 from ${supplierProducts} inner join ${suppliers} on ${suppliers.id} = ${supplierProducts.supplierId} where ${supplierProducts.id} = ${listings.supplierProductId} and ${listingSellable()})`;
}
