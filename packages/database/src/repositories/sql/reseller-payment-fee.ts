import { STANDARD_ASAAS_FEE_RATES } from "@sellbridge/shared/payer-fee";
import { sql, type SQL } from "drizzle-orm";

const MILLIONTHS_PER_WHOLE = 1_000_000;
/** The closed form lands a cent or two off the exact rounding: the search covers both sides. */
const SEARCH_CENTS = 2;

/**
 * The payment fee inside what a reseller pays for products worth `amount` cents, by Asaas's
 * standard prices: the card amount, never below the Pix one, as `resellerPriceCents` asks it.
 */
export function standardPayerFeeSql(amount: SQL): SQL {
  const { pixFixedCents, cardRateMillionths, cardFixedCents } = STANDARD_ASAAS_FEE_RATES;
  const kept = MILLIONTHS_PER_WHOLE - cardRateMillionths;
  const closedForm = sql`ceil((${amount} + ${cardFixedCents})::numeric * ${MILLIONTHS_PER_WHOLE} / ${kept})::bigint`;
  const cardTotal = sql`(
    select min(v) from generate_series(${closedForm} - ${SEARCH_CENTS}, ${closedForm} + ${SEARCH_CENTS}) v
    where v - floor(v::numeric * ${cardRateMillionths} / ${MILLIONTHS_PER_WHOLE}) - ${cardFixedCents} >= ${amount}
  )`;
  return sql`case when ${amount} <= 0 then 0 else greatest(${cardTotal}, ${amount} + ${pixFixedCents}) - ${amount} end`;
}

/**
 * Per order: the payment fee its reseller pays the suppliers, parcel by parcel, own stock left out. A paid parcel
 * counts the fee it was charged; one still unpaid, the standard estimate on its products.
 */
export function orderPayerFeeSql(order: { id: SQL; tenantId: SQL }): SQL {
  return sql`(
  select coalesce(sum(coalesce(paid.fee, ${standardPayerFeeSql(sql`parcel.amount`)})), 0)::bigint
  from (
    select sp.supplier_id, sum(i.unit_cost_cents::bigint * i.quantity) as amount
    from order_items i
    join supplier_products sp on sp.id = i.supplier_product_id
    -- The store's own stock is never paid for: it has no payment fee.
    join suppliers su on su.id = sp.supplier_id and su.catalog_kind = 'supplier'
    where i.order_id = ${order.id} and i.tenant_id = ${order.tenantId}
    group by sp.supplier_id
  ) parcel
  left join lateral (
    select sum(p.payer_fee_cents) as fee
    from order_shipments s
    join shipment_payments p on p.shipment_id = s.id
    where s.order_id = ${order.id} and s.supplier_id = parcel.supplier_id and p.status = 'approved'
  ) paid on true
)`;
}
