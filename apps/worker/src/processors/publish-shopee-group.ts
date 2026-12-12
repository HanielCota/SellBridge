import type { Database } from "@sellbridge/database";
import {
  claimShopeeGroup,
  getShopeeGroupTargets,
  markShopeeGroupFailed,
  markShopeeGroupPublished,
  saveShopeeGroupModels,
  setShopeeGroupProgress,
  type TargetForPublishing,
  type ShopeeGroupClaim,
} from "@sellbridge/database/repositories";
import {
  type PublishProductInput,
  type ShopeeListingModel,
  type ShopeeModelPublishOptions,
  marketplaceError,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { UnrecoverableError } from "bullmq";
import { handleStoreAuthError, storeRateKey } from "../lib/store-access.ts";
import type { JobContext } from "../lib/job-context.ts";
import { createKeyedSerializer } from "../lib/keyed-serializer.ts";
import { reconcilePublicationStock, unitsToSend } from "./publication-stock.ts";
import {
  type PublishDependencies,
  type PublishOutcome,
  publishingCredentials,
  sellableRefusal,
  toPublishProductInput,
  publicationFailure,
} from "./publication-policy.ts";
import { holdUntilAiReady } from "./publication-preparation.ts";

function shopeeGroupOptions(
  database: Database,
  claim: ShopeeGroupClaim,
  target: TargetForPublishing["target"],
): ShopeeModelPublishOptions {
  const knownItemId = target.creationStartedAt && target.externalId?.split(":")[0];
  return {
    creationStartedAt: target.creationStartedAt,
    ...(knownItemId ? { knownItemId } : {}),
    variationsStarted: target.shopeeVariationStartedAt !== null,
    beforeCreate: () => setShopeeGroupProgress(database, claim, "creationStartedAt", true),
    creationRejected: () => setShopeeGroupProgress(database, claim, "creationStartedAt", false),
    // Shopee was searched by the group's SKU in every status after the settle wait: the earlier
    // creation never took, so the mark is cleared and the item created again, like a single
    // listing. Keeping the mark failed every retry with the same message forever.
    creationAbsent: async () => {
      logger.warn("listing.shopee_group_creation_absent", { groupId: claim.groupId });
      await setShopeeGroupProgress(database, claim, "creationStartedAt", false);
    },
    beforeInitVariations: () =>
      setShopeeGroupProgress(database, claim, "shopeeVariationStartedAt", true),
    variationsRejected: () =>
      setShopeeGroupProgress(database, claim, "shopeeVariationStartedAt", false),
    recordModels: (models) => saveShopeeGroupModels(database, claim, models),
  };
}

type ShopeeGroupRows = readonly [TargetForPublishing, ...TargetForPublishing[]];

function shopeeGroupModels(
  dependencies: PublishDependencies,
  rows: ShopeeGroupRows,
): ShopeeListingModel[] {
  return rows.map((row) => ({
    targetId: row.target.id,
    color: row.listing.variantColor ?? row.product.color,
    size: row.listing.variantSize ?? row.product.size,
    colorImageUrl: row.product.imageUrls[0] ?? null,
    gtin: row.product.mercadoLivreAttributes.GTIN ?? null,
    priceCents: row.listing.priceCents,
    stock: unitsToSend(row, dependencies),
  }));
}

function shopeeGroupInput(
  dependencies: PublishDependencies,
  claim: ShopeeGroupClaim,
  rows: ShopeeGroupRows,
  models: readonly ShopeeListingModel[],
): PublishProductInput {
  const [first] = rows;
  const inputs = rows.map((row) => toPublishProductInput(row, dependencies));
  const representative = inputs.reduce((selected, input) =>
    (input.packageWeightGrams ?? 0) > (selected.packageWeightGrams ?? 0) ? input : selected,
  );
  return {
    ...representative,
    idempotencyKey: claim.groupId,
    title: first.listing.useApprovedContent
      ? first.listing.title
      : (first.familyName ?? first.listing.title),
    // One item for the whole grid: the category picked for any of its products.
    shopeeCategoryId: rows.find((row) => row.shopeeCategoryId !== null)?.shopeeCategoryId ?? null,
    imageUrls: [...new Set(inputs.flatMap((input) => input.imageUrls))],
    priceCents: Math.min(...models.map(({ priceCents }) => priceCents)),
  };
}

function assertShopeeGroupSellable(rows: ShopeeGroupRows) {
  for (const row of rows) {
    const reason = sellableRefusal(row);

    if (reason !== null) {
      throw marketplaceError(`${row.listing.title}: ${reason}`, { retryable: false });
    }
  }
}

async function publishGroupOnShopee(
  dependencies: PublishDependencies,
  claim: ShopeeGroupClaim,
  rows: ShopeeGroupRows,
) {
  assertShopeeGroupSellable(rows);
  const [first] = rows;
  const connector = dependencies.connectors.shopee;
  const credentials = publishingCredentials(dependencies, first);

  if (credentials === null || !connector.publishShopeeModels) {
    throw marketplaceError("Conecte novamente a loja Shopee para publicar o produto.", {
      retryable: false,
    });
  }

  const models = shopeeGroupModels(dependencies, rows);
  const input = shopeeGroupInput(dependencies, claim, rows, models);

  return connector.publishShopeeModels(
    credentials,
    { ...input, imageUrls: input.imageUrls.slice(0, 9) },
    models,
    shopeeGroupOptions(dependencies.database, claim, first.target),
  );
}

async function publishClaimedShopeeGroup(
  dependencies: PublishDependencies,
  job: JobContext,
  tenantId: string,
  groupId: string,
): Promise<PublishOutcome> {
  const { database } = dependencies;
  const [first, ...others] = await getShopeeGroupTargets(database, tenantId, groupId);

  if (!first || first.store.marketplace !== "shopee") {
    throw new UnrecoverableError("Grupo de publicação da Shopee indisponível.");
  }

  const rows = [first, ...others] as const;
  const claim: ShopeeGroupClaim = {
    tenantId,
    groupId,
    attempts: new Map(rows.map(({ target }) => [target.id, target.attempts])),
  };
  try {
    const mapped = await publishGroupOnShopee(dependencies, claim, rows);
    await markShopeeGroupPublished(database, claim, mapped);
  } catch (error) {
    await handleStoreAuthError(database, first.store, error);
    const failure = publicationFailure(job, error);
    const { reason, final } = failure;
    await markShopeeGroupFailed(database, claim, failure);
    logger.warn("listing.shopee_group_failed", { tenantId, groupId, reason, error, final });

    if (final) {
      throw new UnrecoverableError(reason);
    }

    throw error;
  }

  for (const {
    target: { id: targetId },
  } of rows) {
    await reconcilePublicationStock(dependencies, { tenantId, targetId }).catch(
      (error: unknown) => {
        logger.warn("listing.shopee_model_sync_pending", { tenantId, targetId, error });
      },
    );
  }

  return "published";
}

async function publishShopeeGroup(
  dependencies: PublishDependencies,
  job: JobContext,
  group: { readonly tenantId: string; readonly groupId: string; readonly storeKey: string },
): Promise<PublishOutcome> {
  const { tenantId, groupId, storeKey } = group;
  await dependencies.acquireRateLimit(storeKey);
  const claimed = await claimShopeeGroup(dependencies.database, tenantId, groupId);

  if (!claimed) {
    return "not_pending";
  }

  return publishClaimedShopeeGroup(dependencies, job, tenantId, groupId);
}

export function createGroupPublisher(dependencies: PublishDependencies) {
  const oneGroupPerStore = createKeyedSerializer();
  // Every target of a group has its own job; one of them publishes the whole group.
  const groupsInLine = new Set<string>();
  return async (
    job: JobContext,
    row: TargetForPublishing,
    groupId: string,
  ): Promise<PublishOutcome> => {
    const { tenantId } = row.target;
    if (groupsInLine.has(groupId)) {
      return "not_pending";
    }

    // Shopee refused items created in a burst on one shop (2026-12-03): one group at a time.
    const storeKey = storeRateKey(row.store);
    groupsInLine.add(groupId);
    try {
      const held = await holdUntilAiReady(dependencies, row, groupId);
      if (held !== null) {
        return held;
      }

      return await oneGroupPerStore(storeKey, () =>
        publishShopeeGroup(dependencies, job, { tenantId, groupId, storeKey }),
      );
    } finally {
      groupsInLine.delete(groupId);
    }
  };
}
