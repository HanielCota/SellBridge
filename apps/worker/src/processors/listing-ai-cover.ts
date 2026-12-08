import type { Database } from "@sellbridge/database";
import {
  listListingAiDrafts,
  putAiGalleryOnListing,
  reserveAutomaticListingAiRetry,
} from "@sellbridge/database/repositories";
import {
  type CoverFailure,
  LISTING_AI_AUTOMATIC_ATTEMPT,
  LISTING_AI_IMAGE_MODEL,
  latestCoverFailure,
  listingAiPhotoUrl,
  nextPublishCoverStep,
} from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";
import type { ListingAiProviderKeys } from "../lib/listing-ai-provider.ts";

/**
 * Shown to the reseller while the publication waits for its cover; it says nothing about the
 * AI credit, which only the team hears about (decision of 07/12/2026).
 */
export const AI_COVER_WAITING_REASON =
  "Estamos fazendo a foto da capa deste anúncio. Ele vai ao ar sozinho assim que ela ficar pronta.";

export const AI_COVER_HELD_REASON =
  "Não conseguimos fazer a foto da capa deste produto, então o anúncio não foi publicado. A equipe do SellBridge já foi avisada e vai resolver.";

const COVER_POSITION = 0;
/** How long a publication waits for a cover the publish screen is still making. */
const WAIT_FOR_RUNNING_COVER_IN_MS = 120_000;
const CHECK_RUNNING_COVER_EVERY_IN_MS = 3_000;

export interface AiCoverDependencies {
  readonly database: Database;
  /** Runs one reserved AI draft now (the listing-ai-draft processor). */
  readonly runDraft: (draftId: string) => Promise<unknown>;
  readonly appUrl: string;
  readonly sleep?: (durationInMs: number) => Promise<void>;
  readonly now?: () => Date;
}

export interface CoverPublication {
  readonly tenantId: string;
  readonly listingId: string;
  readonly productId: string;
  /** The gallery the reseller chose on the publish screen; null keeps the supplier's. */
  readonly listingImageUrls: readonly string[] | null;
  readonly supplierImageUrls: readonly string[];
  /** Cover failures before this moment (the last "Tentar de novo") no longer count; null counts all. */
  readonly coverTriesFrom: Date | null;
}

/**
 * `waiting` keeps the publication back until a later pass makes the cover; `held` ends it, since
 * the AI kept failing on the photo itself. Both name the newest failure, for the team.
 */
export type AiCoverOutcome =
  | { readonly kind: "chosen_by_reseller" | "no_photo" | "ai_cover" }
  | { readonly kind: "waiting" | "held"; readonly cause: string | null };

/**
 * The AI cover step, only where the AI keys are set. An environment without them (the test site,
 * a local machine, or production with the AI switched off on purpose) publishes the supplier's
 * photos as before, instead of holding every publication for a cover that can never be made.
 */
export function aiCoverWhenConfigured(
  keys: ListingAiProviderKeys | null,
  dependencies: AiCoverDependencies,
): AiCoverDependencies | undefined {
  if (keys === null) {
    logger.warn("listing_ai.cover_disabled", {
      reason:
        "As chaves da IA dos anúncios não estão configuradas: os anúncios saem com as fotos do fornecedor.",
    });
    return undefined;
  }

  return dependencies;
}

type CoverRow = Awaited<ReturnType<typeof listListingAiDrafts>>[number];

async function waitFor(durationInMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, durationInMs);
  });
}

async function coverRows(dependencies: AiCoverDependencies, publication: CoverPublication) {
  const rows = await listListingAiDrafts(
    dependencies.database,
    publication.tenantId,
    publication.productId,
  );
  return rows.filter(
    ({ kind, photoPosition }) => kind === "photo" && photoPosition === COVER_POSITION,
  );
}

/** The cover to publish with: the automatic one when ready, else the newest ready version. */
function readyCover(rows: readonly CoverRow[]): CoverRow | undefined {
  const ready = rows.filter(({ status }) => status === "ready");
  return ready.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT) ?? ready.at(-1);
}

function automaticFailures(rows: readonly CoverRow[], triesFrom: Date | null): CoverFailure[] {
  return rows
    .filter(
      ({ attempt, status, createdAt }) =>
        attempt === LISTING_AI_AUTOMATIC_ATTEMPT &&
        status === "failed" &&
        (triesFrom === null || createdAt >= triesFrom),
    )
    .map(({ failureReason, createdAt }) => ({ reason: failureReason, failedAt: createdAt }));
}

async function startAutomaticCover(
  dependencies: AiCoverDependencies,
  publication: CoverPublication,
  sourceImageUrl: string,
): Promise<void> {
  const reservation = await reserveAutomaticListingAiRetry(dependencies.database, {
    tenantId: publication.tenantId,
    supplierProductId: publication.productId,
    kind: "photo",
    photoPosition: COVER_POSITION,
    model: LISTING_AI_IMAGE_MODEL,
    sourceImageUrl,
  });

  if (reservation.outcome !== "reserved") {
    return;
  }

  logger.info("listing_ai.cover_requested_by_publish", {
    tenantId: publication.tenantId,
    draftId: reservation.id,
  });
  await dependencies.runDraft(reservation.id);
}

/** The cover rows once no run is pending, waiting a while for one the publish screen started. */
async function settledCoverRows(dependencies: AiCoverDependencies, publication: CoverPublication) {
  const sleep = dependencies.sleep ?? waitFor;
  let rows = await coverRows(dependencies, publication);
  let waitedInMs = 0;

  while (
    rows.some(({ status }) => status === "pending") &&
    waitedInMs < WAIT_FOR_RUNNING_COVER_IN_MS
  ) {
    await sleep(CHECK_RUNNING_COVER_EVERY_IN_MS);
    waitedInMs += CHECK_RUNNING_COVER_EVERY_IN_MS;
    rows = await coverRows(dependencies, publication);
  }

  return rows;
}

/**
 * Makes sure a publication goes out with an AI cover (decisions of 01/12 and 07/12/2026): it
 * reuses the cover the reseller already has, or runs the free automatic one now, and puts it on
 * the listing. When the AI could not make it, the publication waits and a later pass tries again;
 * it never goes out with the supplier's photo. A gallery the reseller chose is kept as it is.
 */
export async function prepareAiCover(
  dependencies: AiCoverDependencies,
  publication: CoverPublication,
): Promise<AiCoverOutcome> {
  if (publication.listingImageUrls !== null) {
    return { kind: "chosen_by_reseller" };
  }

  const sourceImageUrl = publication.supplierImageUrls[COVER_POSITION];

  if (sourceImageUrl === undefined) {
    return { kind: "no_photo" };
  }

  const now = dependencies.now ?? (() => new Date());
  let rows = await settledCoverRows(dependencies, publication);

  if (
    readyCover(rows) === undefined &&
    nextPublishCoverStep(automaticFailures(rows, publication.coverTriesFrom), now()) === "try_now"
  ) {
    await startAutomaticCover(dependencies, publication, sourceImageUrl);
    rows = await settledCoverRows(dependencies, publication);
  }

  const cover = readyCover(rows);

  if (cover === undefined) {
    const failures = automaticFailures(rows, publication.coverTriesFrom);
    const cause = latestCoverFailure(failures);
    const kind = nextPublishCoverStep(failures, now()) === "give_up" ? "held" : "waiting";
    return { kind, cause };
  }

  const gallery = publication.supplierImageUrls.map((image, position) =>
    position === COVER_POSITION ? listingAiPhotoUrl(dependencies.appUrl, cover.id) : image,
  );
  await putAiGalleryOnListing(
    dependencies.database,
    { tenantId: publication.tenantId, listingId: publication.listingId },
    gallery,
  );
  return { kind: "ai_cover" };
}
