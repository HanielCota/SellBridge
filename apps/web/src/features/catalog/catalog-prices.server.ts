import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { resellerPricing } from "@/features/supplier-payments/reseller-price.server";

/** The cost range of a card that stands for several products, as the reseller pays it. */
function pricedRange<Range extends { minCostCents: number; maxCostCents: number }>(
  range: Range,
  priceOf: (costCents: number) => number,
): Range {
  return {
    ...range,
    minCostCents: priceOf(range.minCostCents),
    maxCostCents: priceOf(range.maxCostCents),
  };
}

/**
 * Catalog products with every supplier cost shown as the price the reseller pays, the payment
 * fee inside: the card's own cost and the range of a model or a joined group alike.
 */
export async function withCatalogResellerPrices<Product extends SellableCatalogProduct>(
  products: readonly Product[],
): Promise<Product[]> {
  if (products.length === 0) {
    return [];
  }
  const priceOf = await resellerPricing(products.map((product) => product.supplierId));
  return products.map((product) => {
    const priceOfProduct = (costCents: number) => priceOf(product.supplierId, costCents);
    const looseGroup = product.looseGroup ?? null;
    return {
      ...product,
      costCents: priceOfProduct(product.costCents),
      model: product.model === null ? null : pricedRange(product.model, priceOfProduct),
      looseGroup: looseGroup === null ? looseGroup : pricedRange(looseGroup, priceOfProduct),
    };
  });
}

/** A colour and size grid with each combination's cost shown as the price the reseller pays. */
export async function withModelResellerPrices<
  Combination extends { costCents: number },
  Model extends { supplierId: string; combinations: readonly Combination[] },
>(model: Model): Promise<Model & { combinations: Combination[] }> {
  const priceOf = await resellerPricing([model.supplierId]);
  return {
    ...model,
    combinations: model.combinations.map((combination) => ({
      ...combination,
      costCents: priceOf(model.supplierId, combination.costCents),
    })),
  };
}
