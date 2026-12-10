import type { Database } from "@sellbridge/database";
import {
  claimTargetForPublishing,
  claimShopeeGroup,
  getShopeeGroupTargets,
  getTargetForPublishing,
  markTargetFailed,
  markTargetPublished,
  markShopeeGroupFailed,
  markShopeeGroupPublished,
  saveShopeeGroupModels,
  setShopeeGroupProgress,
  setTargetCreationStarted,
  reserveMercadoLivreSizeChart,
  recordMercadoLivreSizeChart,
  releaseMercadoLivreSizeChart,
  type TargetForPublishing,
  type ShopeeGroupClaim,
} from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  finalFailureMessage,
  isRetryableError,
  type PublishedListing,
  type PublishProductInput,
  type ShopeeListingModel,
  type ShopeeModelPublishOptions,
  type StoreCredentials,
  marketplaceError,
  refusalFixedBy,
} from "@sellbridge/marketplaces";
import { colorInBlingName } from "@sellbridge/marketplaces/bling";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { unavailableMessage, unavailableReason } from "@sellbridge/shared/catalog-availability";
import {
  STORE_SUPPLIER_CHANGED_MESSAGE,
  storeSupplierRefusal,
} from "@sellbridge/shared/store-supplier";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { readProductFiscal } from "@sellbridge/shared/product-fiscal";
import { shippingWeightGrams } from "@sellbridge/shared/shipping-weight";
import {
  readShopeeAttributeAnswers,
  type ShopeeAttributeAnswer,
} from "@sellbridge/shared/shopee-attributes";
import { youtubeVideoId } from "@sellbridge/shared/product-sale-terms";
import { publishListingJobSchema } from "@sellbridge/shared/queues";
import { SUPPLIER_WITHOUT_RECEIVING_MESSAGE } from "@sellbridge/shared/receiving-rules";
import { UnrecoverableError } from "bullmq";
import {
  handleStoreAuthError,
  resolveStoreCredentials,
  storeRateKey,
} from "../lib/store-access.ts";
import type { JobContext } from "../lib/job-context.ts";
import { createKeyedSerializer } from "../lib/keyed-serializer.ts";
import {
  AI_COVER_HELD_REASON,
  AI_COVER_WAITING_REASON,
  type AiCoverDependencies,
  prepareAiCover,
} from "./listing-ai-cover.ts";
import { type AiTextDependencies, holdUntilAiText } from "./listing-ai-text.ts";
import { reconcilePublicationStock, unitsToSend } from "./publication-stock.ts";

export interface PublishDependencies {
  database: Database;
  connectors: ConnectorRegistry;
  cipher: TokenCipher;
  /** Waits for the per-store rate limit before calling the marketplace. */
  acquireRateLimit: (key: string) => Promise<void>;
  /** Sellable units never offered on marketplaces (STOCK_SAFETY_UNITS). */
  safetyUnits: number;
  /** Units Shopee listings show on top of the real ones (SHOPEE_SHOWCASE_UNITS). */
  showcaseUnits: number;
  /** Makes the AI cover a listing goes out with; without it, listings keep their photos. */
  aiCover?: AiCoverDependencies | undefined;
  /** Writes the AI title and description a listing goes out with; without it, listings keep their text. */
  aiText?: AiTextDependencies | undefined;
}

/** `not_pending`: another job owns the target, or it already failed or is paused. */
export type PublishOutcome =
  | "published"
  | "paused"
  | "already_published"
  | "not_pending"
  | "waiting_for_cover"
  | "waiting_for_text";

const UNEXPECTED_FAILURE_REASON =
  "A publicação falhou por um erro do SellBridge. Clique em Tentar de novo; se continuar, fale com o suporte.";
const DISCONNECTED_STORE_REASON =
  "A loja está desconectada. Conecte a loja de novo em Lojas e clique em Tentar de novo.";

async function loadTarget(dependencies: PublishDependencies, tenantId: string, targetId: string) {
  try {
    return await getTargetForPublishing(dependencies.database, tenantId, targetId);
  } catch (error) {
    if (hasErrorCode(error, "NOT_FOUND")) {
      throw new UnrecoverableError(`Publicação ${targetId} não encontrada para esta conta`);
    }
    throw error;
  }
}

type CoverGate =
  { readonly kind: "go" } | { readonly kind: "waiting" | "held"; readonly cause: string | null };

const COVER_READY: CoverGate = { kind: "go" };

/** Puts the AI cover on the listing before it goes out, or says why it must wait or stop. */
async function coverGate(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): Promise<CoverGate> {
  if (dependencies.aiCover === undefined) {
    return COVER_READY;
  }

  const outcome = await prepareAiCover(dependencies.aiCover, {
    tenantId: row.listing.tenantId,
    listingId: row.listing.id,
    productId: row.product.id,
    listingImageUrls: row.listing.imageUrls,
    supplierImageUrls: row.product.imageUrls,
    coverTriesFrom: row.target.coverTriesFrom,
  });

  if (outcome.kind === "waiting" || outcome.kind === "held") {
    return outcome;
  }

  return COVER_READY;
}

/** Prepares the AI cover of every product of a Shopee group, which goes out as one item. */
async function groupCoverGate(
  dependencies: PublishDependencies,
  tenantId: string,
  groupId: string,
): Promise<CoverGate> {
  const rows = await getShopeeGroupTargets(dependencies.database, tenantId, groupId);
  const gates = await Promise.all(rows.map((row) => coverGate(dependencies, row)));
  return (
    gates.find(({ kind }) => kind === "held") ??
    gates.find(({ kind }) => kind === "waiting") ??
    COVER_READY
  );
}

/**
 * Keeps a publication back until its AI cover exists (decision of 07/12/2026): it stays pending,
 * so the publish recovery sweep runs it again, and it is logged once when it starts waiting.
 */
async function holdForCover(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
  gate: Exclude<CoverGate, { kind: "go" }>,
): Promise<PublishOutcome> {
  const context = {
    tenantId: row.target.tenantId,
    listingTargetId: row.target.id,
    listingId: row.listing.id,
    cause: gate.cause,
  };

  if (gate.kind === "held") {
    logger.error("listing_ai.cover_gave_up", {
      ...context,
      reason: "A IA falhou várias vezes na foto da capa; o anúncio não foi publicado.",
    });
    return failPermanently(dependencies, row.target.id, AI_COVER_HELD_REASON);
  }

  if (row.target.errorReason !== AI_COVER_WAITING_REASON) {
    logger.warn("listing_ai.cover_waiting", context);
  }

  await markTargetFailed(dependencies.database, row.target.id, AI_COVER_WAITING_REASON, {
    final: false,
  });
  return "waiting_for_cover";
}

/**
 * Holds a publication (or a whole Shopee group, which goes out as one item) until the AI wrote
 * its text and made its cover; null when it may go out.
 */
async function holdUntilAiReady(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
  groupId: string | null,
): Promise<PublishOutcome | null> {
  if (row.listing.useApprovedContent) {
    return null;
  }
  const { tenantId } = row.target;
  const rows =
    groupId === null
      ? [row]
      : await getShopeeGroupTargets(dependencies.database, tenantId, groupId);
  const textHold = await holdUntilAiText(dependencies.database, dependencies.aiText, rows, row);

  if (textHold !== null) {
    return textHold;
  }

  const gate =
    groupId === null
      ? await coverGate(dependencies, row)
      : await groupCoverGate(dependencies, tenantId, groupId);

  if (gate.kind === "go") {
    return null;
  }

  return holdForCover(dependencies, row, gate);
}

async function failPermanently(
  dependencies: PublishDependencies,
  targetId: string,
  reason: string,
): Promise<never> {
  await markTargetFailed(dependencies.database, targetId, reason, { final: true });
  throw new UnrecoverableError(reason);
}

/** Only connected stores with an access token can receive new listings. */
function publishingCredentials(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): StoreCredentials | null {
  if (row.store.status !== "connected") {
    return null;
  }
  return resolveStoreCredentials(dependencies.cipher, row.store);
}

/**
 * The colour and size the reseller confirmed when she grouped separate products fill the sheet
 * where the supplier left them empty, so a Mercado Livre family tells its items apart. They come
 * before the colour guessed from the Bling name, so the item matches the option she confirmed.
 */
function attributesWithConfirmedOptions(row: TargetForPublishing): Record<string, string> {
  const stored = row.product.mercadoLivreAttributes;
  const confirmed = { COLOR: row.listing.variantColor, SIZE: row.listing.variantSize };
  const missing = Object.entries(confirmed).flatMap(([key, value]) =>
    value === null || (stored[key] ?? "").trim() !== "" ? [] : [[key, value] as const],
  );
  return attributesWithNamedColor({
    ...row.product,
    mercadoLivreAttributes: { ...stored, ...Object.fromEntries(missing) },
  });
}

/**
 * The product's sheet, with the colour its Bling name gives when the sheet has none: a Bling
 * variation imported as a product of its own names its colour only there. The supplier's own
 * colour always wins.
 */
function attributesWithNamedColor(product: TargetForPublishing["product"]): Record<string, string> {
  const stored = product.mercadoLivreAttributes;
  if ((stored.COLOR ?? "").trim() !== "") {
    return stored;
  }
  const color = colorInBlingName(product.title);
  if (color === null) {
    return stored;
  }
  logger.info("publish_listing.color_from_name", { productId: product.id });
  return { ...stored, COLOR: color };
}

/** What the reseller answered for Shopee; unreadable stored answers are logged and dropped. */
function shopeeAnswers(row: TargetForPublishing): ShopeeAttributeAnswer[] {
  const answers = readShopeeAttributeAnswers(row.listing.shopeeAttributeAnswers);
  if (answers === null) {
    logger.warn("publish_listing.shopee_answers_unreadable", { listingId: row.listing.id });
    return [];
  }
  return answers;
}

function toPublishProductInput(
  row: TargetForPublishing,
  dependencies: PublishDependencies,
): PublishProductInput {
  const fiscal = readProductFiscal(row.product.fiscal);
  return {
    idempotencyKey: row.target.idempotencyKey,
    title: row.listing.title,
    description: row.listing.description,
    priceCents: row.listing.priceCents,
    stock: unitsToSend(row, dependencies),
    sku: row.product.sku,
    // The gallery the reseller picked with AI photos wins over the supplier's.
    imageUrls: row.listing.imageUrls ?? row.product.imageUrls,
    mercadoLivreAttributes: attributesWithConfirmedOptions(row),
    shopeeAttributeAnswers: shopeeAnswers(row),
    shopeeCategoryId: row.shopeeCategoryId,
    mercadoLivreCategoryId: row.product.mercadoLivreCategoryId,
    saleTerms: {
      warrantyType: row.product.warrantyType,
      warrantyDays: row.product.warrantyDays,
      madeToOrderDays: row.product.madeToOrderDays,
    },
    videoId: row.product.videoUrl === null ? null : youtubeVideoId(row.product.videoUrl),
    // The packed weight the fee model prices shipping on, else the product's own (shipping-weight.ts).
    packageWeightGrams: shippingWeightGrams({
      mercadoLivreAttributes: row.product.mercadoLivreAttributes,
      netWeightGrams: fiscal.netWeightGrams,
    }),
    productFiscal: { ncm: fiscal.ncm, origin: fiscal.origin, unit: fiscal.unit, cest: fiscal.cest },
    familyName: row.familyName,
    familyOptional: row.familyFromSelection,
  };
}

interface PublishAttempt {
  readonly dependencies: PublishDependencies;
  readonly job: JobContext;
  readonly tenantId: string;
  readonly listingTargetId: string;
  readonly row: TargetForPublishing;
  readonly credentials: StoreCredentials;
}

function parsePublishJob(job: JobContext): { tenantId: string; listingTargetId: string } {
  const parsed = publishListingJobSchema.safeParse(job.data);
  if (!parsed.success) {
    throw new UnrecoverableError("Payload do job de publicação inválido");
  }
  return parsed.data;
}

function sizeChartCreationOptions({ dependencies: { database }, row }: PublishAttempt) {
  if (row.store.marketplace !== "mercado_livre") {
    return {};
  }
  return {
    sizeChartCreation: {
      reserve: (key: string) => reserveMercadoLivreSizeChart(database, key),
      complete: (key: string, chartId: string) =>
        recordMercadoLivreSizeChart(database, key, chartId),
      release: (key: string) => releaseMercadoLivreSizeChart(database, key),
    },
  };
}

async function callMarketplace(attempt: PublishAttempt) {
  const { dependencies, row } = attempt;
  // Read right after this run's claim, so `attempts` is the claim this run holds.
  const claim = { listingTargetId: row.target.id, attempts: row.target.attempts };
  const input = toPublishProductInput(row, dependencies);

  try {
    const connector = dependencies.connectors[row.store.marketplace];
    const result = await connector.publishProduct(attempt.credentials, input, {
      ...sizeChartCreationOptions(attempt),
      creationStartedAt: row.target.creationStartedAt,
      beforeCreate: () => setTargetCreationStarted(dependencies.database, claim, true),
      creationRejected: () => setTargetCreationStarted(dependencies.database, claim, false),
      creationAbsent: () => setTargetCreationStarted(dependencies.database, claim, false),
    });
    return { result, input };
  } catch (error) {
    return handlePublishFailure(attempt, error);
  }
}

/**
 * The listing already exists on the marketplace here, so a failure must not reach the retry
 * path: another attempt would create a duplicate. The target stays "publishing" and
 * `failStalledPublications` turns it into an error the reseller can check.
 */
async function persistPublishedListing(
  attempt: PublishAttempt,
  result: PublishedListing,
): Promise<void> {
  try {
    await markTargetPublished(attempt.dependencies.database, attempt.listingTargetId, result);
  } catch (error) {
    logger.error("listing.persist_after_publish_failed", {
      tenantId: attempt.tenantId,
      listingTargetId: attempt.listingTargetId,
      externalId: result.externalId,
      error,
    });
    throw new UnrecoverableError(`Anúncio ${result.externalId} criado, mas não foi salvo`);
  }
}

async function publishClaimedTarget(attempt: PublishAttempt): Promise<PublishOutcome> {
  const { result, input } = await callMarketplace(attempt);
  await persistPublishedListing(attempt, result);
  const status = await reconcilePublicationStock(attempt.dependencies, {
    tenantId: attempt.tenantId,
    targetId: attempt.listingTargetId,
    ...(result.recovered === true
      ? {}
      : {
          sent: {
            stock: input.stock,
            priceCents: input.priceCents,
          },
        }),
  });
  logger.info("listing.published", {
    tenantId: attempt.tenantId,
    listingTargetId: attempt.listingTargetId,
    externalId: result.externalId,
  });
  return status === "paused" ? "paused" : "published";
}

async function handlePublishFailure(attempt: PublishAttempt, error: unknown): Promise<never> {
  const { dependencies, job, tenantId, listingTargetId } = attempt;
  await handleStoreAuthError(dependencies.database, attempt.row.store, error);
  const retriesRanOut = isRetryableError(error) && job.attemptsMade + 1 >= job.maxAttempts;
  const isFinal = !isRetryableError(error) || retriesRanOut;
  const reason = finalFailureMessage(error, { retriesRanOut, fallback: UNEXPECTED_FAILURE_REASON });
  await markTargetFailed(dependencies.database, listingTargetId, reason, {
    final: isFinal,
    fixedBy: refusalFixedBy(error),
  });
  logger.warn("listing.publish_failed", { tenantId, listingTargetId, reason, isFinal, error });
  if (isFinal) {
    throw new UnrecoverableError(reason);
  }
  throw error;
}

/** Targets this job must leave alone: already live, owned by another job, failed or paused. */
function outcomeWithoutPublishing(row: TargetForPublishing): PublishOutcome | null {
  if (row.target.status === "published") {
    return "already_published";
  }
  if (row.target.status !== "pending") {
    return "not_pending";
  }
  return null;
}

/**
 * A product deactivated after the job was queued is not sent, nor one whose shop stopped selling
 * its supplier meanwhile, nor one whose supplier the receiving-account rule now hides.
 */
function sellableRefusal(row: TargetForPublishing): string | null {
  if (row.target.pauseRequested) {
    return "Esta publicação foi interrompida. Reative o produto e publique de novo.";
  }

  const reason = unavailableReason(row.availability);

  if (reason !== null) {
    return unavailableMessage(reason);
  }

  if (
    row.source.catalogKind === "supplier" &&
    storeSupplierRefusal(row.storeSupplierIds, row.product.supplierId) === "other_supplier"
  ) {
    return STORE_SUPPLIER_CHANGED_MESSAGE;
  }

  if (!row.supplierReceivingRuleMet) {
    return SUPPLIER_WITHOUT_RECEIVING_MESSAGE;
  }

  return null;
}

async function requireSellable(dependencies: PublishDependencies, row: TargetForPublishing) {
  const reason = sellableRefusal(row);

  if (reason !== null) {
    await failPermanently(dependencies, row.target.id, reason);
  }
}

async function requireCredentials(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): Promise<StoreCredentials> {
  const credentials = publishingCredentials(dependencies, row);

  if (!credentials) {
    return failPermanently(dependencies, row.target.id, DISCONNECTED_STORE_REASON);
  }

  return credentials;
}

/** Waits for the store's rate limit first, so the claim is taken right before the call. */
async function claimWhenRateAllows(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): Promise<boolean> {
  await dependencies.acquireRateLimit(storeRateKey(row.store));
  return claimTargetForPublishing(dependencies.database, row.target.id);
}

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
    const retriesRanOut = isRetryableError(error) && job.attemptsMade + 1 >= job.maxAttempts;
    const final = !isRetryableError(error) || retriesRanOut;
    const reason = finalFailureMessage(error, {
      retriesRanOut,
      fallback: UNEXPECTED_FAILURE_REASON,
    });
    await markShopeeGroupFailed(database, claim, { reason, final, fixedBy: refusalFixedBy(error) });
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

export function createPublishListingProcessor(dependencies: PublishDependencies) {
  const oneGroupPerStore = createKeyedSerializer();
  // Every target of a group has its own job; one of them publishes the whole group.
  const groupsInLine = new Set<string>();

  return async function processPublishListing(job: JobContext): Promise<PublishOutcome> {
    const { tenantId, listingTargetId } = parsePublishJob(job);
    const row = await loadTarget(dependencies, tenantId, listingTargetId);
    const skipped = outcomeWithoutPublishing(row);
    if (skipped) {
      if (
        row.target.externalId !== null &&
        (row.target.status === "published" || row.target.status === "paused")
      ) {
        await reconcilePublicationStock(dependencies, { tenantId, targetId: listingTargetId });
      }
      return skipped;
    }

    const groupId = row.target.shopeeGroupId;
    if (groupId !== null && row.store.marketplace === "shopee") {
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
    }

    await requireSellable(dependencies, row);
    await requireCredentials(dependencies, row);
    const held = await holdUntilAiReady(dependencies, row, null);
    if (held !== null) {
      return held;
    }
    const claimed = await claimWhenRateAllows(dependencies, row);
    if (!claimed) {
      return "not_pending";
    }
    const current = await loadTarget(dependencies, tenantId, listingTargetId);
    await requireSellable(dependencies, current);
    const credentials = await requireCredentials(dependencies, current);
    return publishClaimedTarget({
      dependencies,
      job,
      tenantId,
      listingTargetId,
      row: current,
      credentials,
    });
  };
}
