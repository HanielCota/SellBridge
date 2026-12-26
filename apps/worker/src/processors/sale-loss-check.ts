import { createHash } from "node:crypto";
import type { Database } from "@sellbridge/database";
import {
  findLiveListingsSoldIn,
  type LiveListing,
  NEWS_WINDOW_MILLISECONDS,
  notifyMarketplaceFeeRise,
  pauseListingsLosingMoney,
} from "@sellbridge/database/repositories";
import type { MarketplaceOrder } from "@sellbridge/marketplaces";
import {
  type ChannelFeeContext,
  channelFeeSegments,
  channelSaleFees,
  totalChannelFeeCents,
} from "@sellbridge/shared/channel-fees";
import { type FeeSchedule, priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { logger } from "@sellbridge/shared/logger";
import { type Cents, formatCents } from "@sellbridge/shared/money";
import { isFeeRise } from "../lib/marketplace-fee-rise.ts";
import type { ReadResellerPricing } from "../lib/reseller-pricing.ts";

export interface SaleLossCheckDependencies {
  database: Database;
  schedule: FeeSchedule;
  readResellerPricing: ReadResellerPricing;
  requestStockSync: () => Promise<void>;
}

const SOLD_STATUSES: ReadonlySet<MarketplaceOrder["status"]> = new Set([
  "paid",
  "shipped",
  "delivered",
]);

const OUTDATED_TABLE_REASON =
  "Uma venda da Shopee deu prejuízo com a taxa cobrada de verdade, mas a nossa tabela de taxas diz que o preço paga. Confira a tabela de taxas da Shopee no código.";

const RAISED_FEE_REASON =
  "Uma venda da Shopee pagou mais taxa do que a nossa tabela prevê. Confira a tabela de taxas da Shopee no código.";

/** Shopee charges by the price alone. */
const SHOPEE_FEE_CONTEXT: ChannelFeeContext = {
  mercadoLivreCommissionBasisPoints: 0,
  weightGrams: 0,
};

/**
 * Names the rise by the fee table it goes past: every sale pays it until the team corrects the
 * table, and the reseller hears of it once.
 */
const SHOPEE_FEE_TABLE_ID = createHash("sha256")
  .update(JSON.stringify(channelFeeSegments("shopee", SHOPEE_FEE_CONTEXT)))
  .digest("hex")
  .slice(0, 16);

interface ChargedSale {
  unitPriceCents: Cents;
  unitFeeCents: Cents;
}

/**
 * What the marketplace charged per unit, when the sale tells it plainly: one product, the escrow
 * read, and nothing off the item prices. A coupon, a bundle or a cart of several products mixes
 * in costs that the next sale may not have; the affiliates' commission is the seller's own choice.
 */
function chargedPerUnit(order: MarketplaceOrder): ChargedSale | null {
  const [item] = order.items;
  if (
    item === undefined ||
    order.items.length > 1 ||
    order.marketplaceFeeCents === undefined ||
    order.totalIsEstimate === true ||
    order.totalCents !== item.unitPriceCents * item.quantity
  ) {
    return null;
  }
  const feeCents = order.marketplaceFeeCents - (order.affiliateFeeCents ?? 0);
  return {
    unitPriceCents: item.unitPriceCents,
    unitFeeCents: Math.round(feeCents / item.quantity),
  };
}

function lossAdvice(sale: ChargedSale, costCents: Cents): string {
  const lossCents = costCents + sale.unitFeeCents - sale.unitPriceCents;
  return `Numa venda de ${formatCents(sale.unitPriceCents)}, a Shopee cobrou ${formatCents(sale.unitFeeCents)} de taxas e o produto custa ${formatCents(costCents)}: faltaram ${formatCents(lossCents)}`;
}

/** The team keeps Shopee's fee table by hand: a loss it does not foresee means it is outdated. */
function reportOutdatedTable(listing: LiveListing, schedule: FeeSchedule, orderId: string): void {
  const foreseen = priceFloorProblemOnChannels(listing.priceCents, listing, schedule, ["shopee"]);
  if (foreseen !== null) {
    return;
  }
  logger.warn("shopee.fee_table_outdated", {
    tenantId: listing.tenantId,
    listingId: listing.listingId,
    orderId,
    problemKey: "shopee-fee-table",
    reason: OUTDATED_TABLE_REASON,
  });
}

/** Tells the reseller, once per rise, that a sale that still paid cost more than the fee table. */
async function reportRaisedFee(
  dependencies: SaleLossCheckDependencies,
  sale: { orderId: string; orderedAt: Date; listing: LiveListing; charged: ChargedSale },
): Promise<void> {
  const { orderId, orderedAt, listing, charged } = sale;
  const { tenantId, listingId } = listing;
  const expectedCents = totalChannelFeeCents(
    channelSaleFees("shopee", charged.unitPriceCents, SHOPEE_FEE_CONTEXT),
  );
  const rose = isFeeRise({ beforeCents: expectedCents, nowCents: charged.unitFeeCents });
  // An old sale brought in by the sync paid the fee of its time, not today's.
  if (!rose || Date.now() - orderedAt.getTime() > NEWS_WINDOW_MILLISECONDS) {
    return;
  }
  const told = await notifyMarketplaceFeeRise(dependencies.database, {
    tenantId,
    channel: "shopee",
    change: SHOPEE_FEE_TABLE_ID,
  });
  if (told) {
    logger.warn("shopee.fee_table_outdated", {
      tenantId,
      listingId,
      orderId,
      problemKey: "shopee-fee-table",
      reason: RAISED_FEE_REASON,
    });
  }
}

/**
 * Pauses a live listing whose Shopee sale lost money with the fee really charged, and tells its
 * reseller; one that still pays a higher fee stays on sale. Shopee cannot be asked for its fees, so the sale is where a rise shows (Guilherme,
 * 22/12/2026). Returns whether the listing was paused.
 */
export function createSaleLossCheck(dependencies: SaleLossCheckDependencies) {
  return async function checkSaleLoss(sale: {
    orderId: string;
    order: MarketplaceOrder;
  }): Promise<boolean> {
    const { orderId, order } = sale;
    const charged = chargedPerUnit(order);
    if (charged === null || !SOLD_STATUSES.has(order.status)) {
      return false;
    }
    const [sold] = await findLiveListingsSoldIn(dependencies.database, {
      orderId,
      marketplace: "shopee",
    });
    // A price changed since the sale is judged by its own sales.
    if (sold === undefined || sold.priceCents !== charged.unitPriceCents) {
      return false;
    }
    const priceOf = await dependencies.readResellerPricing([sold.supplierId]);
    const costCents = priceOf(sold.supplierId, sold.costCents);
    if (charged.unitPriceCents >= costCents + charged.unitFeeCents) {
      await reportRaisedFee(dependencies, {
        orderId,
        orderedAt: order.orderedAt,
        listing: sold,
        charged,
      });
      return false;
    }
    const { listingId, title, tenantId } = sold;
    reportOutdatedTable({ ...sold, costCents }, dependencies.schedule, orderId);
    await pauseListingsLosingMoney(
      dependencies.database,
      tenantId,
      [{ listingId, title, problem: lossAdvice(charged, costCents) }],
      "marketplace_fee",
    );
    await dependencies.requestStockSync();
    return true;
  };
}
