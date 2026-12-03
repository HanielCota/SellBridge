import { billingRules } from "@/features/billing/billing-config.server";
import {
  assertBillingCapacity,
  createListingFamilyWithListings,
  findConnectedStores,
} from "@sellbridge/database/repositories";
import { bulkListingSlots } from "@sellbridge/shared/listing-grouping";
import { logger } from "@sellbridge/shared/logger";
import { enqueueTargets, publishListings } from "@/features/listings/publish-listing.server";
import { database } from "@/lib/server/database";
import type { SplitDrafts } from "./bulk-listing-groups";

interface BulkDraft {
  supplierProductId: string;
  title: string;
  description: string;
  priceCents: number;
  storeConnectionIds: string[];
}

function storesOf(drafts: readonly BulkDraft[]): string[] {
  return [...new Set(drafts.flatMap((draft) => draft.storeConnectionIds))];
}

async function shopeeStoreIds(tenantId: string, storeIds: readonly string[]): Promise<Set<string>> {
  const stores = await findConnectedStores(database, tenantId, [...storeIds]);
  return new Set(stores.filter((store) => store.marketplace === "shopee").map(({ id }) => id));
}

/** The whole batch must fit the plan before anything is written, groups included. */
async function assertBatchFitsPlan(tenantId: string, split: SplitDrafts<BulkDraft>) {
  const rules = billingRules();
  if (rules === null) {
    return;
  }
  const allDrafts = [...split.singles, ...split.groups.flatMap((group) => group.drafts)];
  const shopee = await shopeeStoreIds(tenantId, storesOf(allDrafts));
  await assertBillingCapacity(database, {
    tenantId,
    rules,
    resource: "listings",
    requested: bulkListingSlots({
      singles: split.singles,
      groups: split.groups.map((group) => group.drafts),
      isShopee: (storeId) => shopee.has(storeId),
    }),
  });
}

async function publishGroups(
  tenantId: string,
  groups: SplitDrafts<BulkDraft>["groups"],
): Promise<string[]> {
  const targetIds: string[] = [];
  try {
    for (const group of groups) {
      const created = await createListingFamilyWithListings(
        database,
        tenantId,
        {
          modelId: null,
          familyName: group.title,
          billing: billingRules(),
          listings: group.drafts.map((draft) => ({
            supplierProductId: draft.supplierProductId,
            title: draft.title,
            description: draft.description,
            priceCents: draft.priceCents,
            color: draft.color,
            size: draft.size,
          })),
        },
        storesOf(group.drafts),
      );
      targetIds.push(...created.targetIds);
    }
  } finally {
    // Groups created before a failure still get queued instead of staying pending forever.
    await enqueueTargets(tenantId, targetIds);
  }
  return targetIds;
}

/**
 * Publishes a bulk batch whose products the reseller partly grouped: each group becomes one
 * listing family (one Shopee item with colour and size choices), the rest one listing per product.
 */
export async function publishGroupedBatch(
  tenantId: string,
  split: SplitDrafts<BulkDraft>,
): Promise<string[]> {
  await assertBatchFitsPlan(tenantId, split);
  const groupTargets = await publishGroups(tenantId, split.groups);
  logger.info("listing.bulk_groups_published", {
    tenantId,
    groups: split.groups.length,
    targets: groupTargets.length,
  });
  if (split.singles.length === 0) {
    return groupTargets;
  }
  return [...groupTargets, ...(await publishListings(tenantId, split.singles))];
}
