import type { Database } from "@sellbridge/database";
import {
  listListingAiDrafts,
  reserveAutomaticListingAiDraft,
  putAiGalleryOnListing,
} from "@sellbridge/database/repositories";
import {
  LISTING_AI_AUTOMATIC_ATTEMPT,
  LISTING_AI_IMAGE_MODEL,
  listingAiPhotoUrl,
} from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";

/**
 * What a publication does when the AI could not make its cover. `publish_original` sends the
 * supplier's photo, as the publish screen does when the AI is off; `hold` fails the publication
 * so the reseller retries it later.
 */
export const WHEN_AI_COVER_FAILS: "publish_original" | "hold" = "publish_original";

export const AI_COVER_HELD_REASON =
  "A IA não conseguiu refazer a foto da capa. Clique em Tentar de novo em alguns minutos; se continuar, fale com o suporte.";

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
}

export interface CoverPublication {
  readonly tenantId: string;
  readonly listingId: string;
  readonly productId: string;
  /** The gallery the reseller chose on the publish screen; null keeps the supplier's. */
  readonly listingImageUrls: readonly string[] | null;
  readonly supplierImageUrls: readonly string[];
}

export type AiCoverOutcome = "chosen_by_reseller" | "no_photo" | "ai_cover" | "original" | "held";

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

async function startAutomaticCover(
  dependencies: AiCoverDependencies,
  publication: CoverPublication,
  sourceImageUrl: string,
): Promise<void> {
  const reservation = await reserveAutomaticListingAiDraft(dependencies.database, {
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
 * Makes sure a publication goes out with an AI cover (decision of 01/12/2026): it reuses the
 * cover the reseller already has, or runs the free automatic one now, and puts it on the listing.
 * A gallery the reseller chose on the publish screen is kept as it is.
 *
 * @returns `held` when the AI made no cover and {@link WHEN_AI_COVER_FAILS} says not to publish.
 */
export async function prepareAiCover(
  dependencies: AiCoverDependencies,
  publication: CoverPublication,
): Promise<AiCoverOutcome> {
  if (publication.listingImageUrls !== null) {
    return "chosen_by_reseller";
  }

  const sourceImageUrl = publication.supplierImageUrls[COVER_POSITION];

  if (sourceImageUrl === undefined) {
    return "no_photo";
  }

  await startAutomaticCover(dependencies, publication, sourceImageUrl);
  const cover = readyCover(await settledCoverRows(dependencies, publication));

  if (cover === undefined) {
    logger.warn("listing_ai.cover_missing_on_publish", {
      tenantId: publication.tenantId,
      listingId: publication.listingId,
      rule: WHEN_AI_COVER_FAILS,
    });
    return WHEN_AI_COVER_FAILS === "hold" ? "held" : "original";
  }

  const gallery = publication.supplierImageUrls.map((image, position) =>
    position === COVER_POSITION ? listingAiPhotoUrl(dependencies.appUrl, cover.id) : image,
  );
  await putAiGalleryOnListing(
    dependencies.database,
    { tenantId: publication.tenantId, listingId: publication.listingId },
    gallery,
  );
  return "ai_cover";
}
