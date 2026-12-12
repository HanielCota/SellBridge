import type { BulkPublishSkip } from "@sellbridge/shared/bulk-publish-plan";
import {
  type GridListingOutcome,
  prepareGridListingForTenant,
} from "@/features/listings/grid-listing-commands.server";
import type { ModelGroup } from "./bulk-listing-groups";

export interface ModelBatchOutcome {
  published: number;
  skipped: BulkPublishSkip[];
  targetIds: string[];
}

/**
 * Publishes each model card through the supplier's grid: one Shopee item with the colours and
 * sizes she chose (an empty one keeps stock zero), one listing per colour and size elsewhere.
 *
 * @param priceOf - Each combination's price in cents under the batch's rule.
 */
export async function publishModelGroups(
  tenantId: string,
  input: {
    groups: readonly ModelGroup[];
    priceOf: ReadonlyMap<string, number>;
    storeConnectionIds: readonly string[];
  },
): Promise<ModelBatchOutcome> {
  const prepared: (() => Promise<GridListingOutcome>)[] = [];
  for (const group of input.groups) {
    const combinationPrices = group.productIds.flatMap((supplierProductId) => {
      const priceCents = input.priceOf.get(supplierProductId);
      return priceCents === undefined ? [] : [{ supplierProductId, priceCents }];
    });
    const [first] = combinationPrices;
    if (first === undefined) {
      throw new Error(`Model ${group.modelId} reached publishing without a price`);
    }
    const publish = await prepareGridListingForTenant(tenantId, {
      modelId: group.modelId,
      priceCents: first.priceCents,
      combinationPrices,
      supplierProductIds: group.productIds,
      storeConnectionIds: [...input.storeConnectionIds],
    });
    prepared.push(publish);
  }

  const outcome: ModelBatchOutcome = { published: 0, skipped: [], targetIds: [] };
  for (const publish of prepared) {
    const created = await publish();
    outcome.published += created.published;
    outcome.targetIds.push(...created.targetIds);
    outcome.skipped.push(
      ...created.skipped.map((skip) => ({
        productId: skip.supplierProductId,
        title: skip.title,
        reason:
          skip.reason.kind === "out_of_stock"
            ? ("out_of_stock" as const)
            : ("already_published" as const),
      })),
    );
  }
  return outcome;
}
