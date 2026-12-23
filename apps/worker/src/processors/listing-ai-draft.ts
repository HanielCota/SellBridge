import type { Database } from "@sellbridge/database";
import {
  completeListingAiDraft,
  countCoversPaidOrAhead,
  failListingAiDraft,
  findListingAiDraftJob,
  listCoverFingerprints,
  listEarlierListingAiPhotos,
  type ListingAiDraftFailure,
  type ListingAiDraftUsage,
} from "@sellbridge/database/repositories";
import {
  downloadPublicImage,
  coverFingerprint,
  photoDifference,
  placedUnlike,
  resolveHostWithDns,
  withoutMetadata,
} from "@sellbridge/marketplaces";
import { COVER_TOO_SIMILAR_BELOW } from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";
import { hostnameWithoutBrackets, isNonPublicAddress } from "@sellbridge/shared/network-address";
import { listingAiDraftJobSchema } from "@sellbridge/shared/queues";
import { coverPrompt, coverScenes, seedFrom } from "../lib/cover-scene.ts";
import type { JobContext } from "../lib/job-context.ts";
import {
  catalogPhoto,
  createListingAiProvider,
  galleryPrompt,
  ListingAiProviderError,
  type CameraAngle,
  type ListingAiProviderKeys,
  type Photo,
  type ProviderRefusal,
} from "../lib/listing-ai-provider.ts";
import { checkSameProduct } from "../lib/product-check.ts";
import { makeDistinctCover } from "./listing-ai-cover-photo.ts";
import {
  photoDistinctness,
  type PhotoReference,
  photoUnlikeEarlier,
  SAME_SCENE_TOO_SIMILAR_BELOW,
} from "./listing-ai-photo-check.ts";
import { TitleCorrectionError, writeListingTitle } from "./listing-ai-title.ts";

const DESCRIPTION_APPROACHES = [
  "Start with the product's main function and organize the supporting details by topic.",
  "Start with what the customer receives and explain the product's details in short paragraphs.",
  "Lead with the most specific verified feature and group related specifications together.",
] as const;
/** Each new attempt on a gallery photo tries another angle; front view invents the least. */
const GALLERY_ANGLES: readonly CameraAngle[] = ["front", "threeQuarter", "topDown"];

export interface ListingAiDraftDependencies {
  readonly database: Database;
  /** Null when the provider keys are not configured: every attempt fails as `not_configured`. */
  readonly keys: ListingAiProviderKeys | null;
  readonly fetchImplementation?: typeof fetch;
  readonly downloadImage?: DownloadImage;
}

type DownloadImage = ReturnType<typeof downloadPublicImage>;
type DraftJob = NonNullable<Awaited<ReturnType<typeof findListingAiDraftJob>>>;
type Provider = ReturnType<typeof createListingAiProvider>;
type Outcome =
  | { kind: "ready"; result: Parameters<typeof completeListingAiDraft>[2] }
  | { kind: "failed"; reason: ListingAiDraftFailure; usage: ListingAiDraftUsage | null };

const COVER_POSITION = 0;
/** Covers paid per hour for all resellers, so a burst cannot drain the credit (14/12/2026). */
export const MAX_COVERS_PER_HOUR = 100;
const HOUR_IN_MS = 60 * 60 * 1000;

export function galleryAngleFor(attempt: number): CameraAngle {
  return GALLERY_ANGLES[(attempt - 1) % GALLERY_ANGLES.length] ?? "front";
}

async function loadSourcePhoto(download: DownloadImage, source: string | null) {
  const url = source === null ? null : URL.parse(source);

  if (
    url === null ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    isNonPublicAddress(hostnameWithoutBrackets(url.hostname))
  ) {
    return null;
  }

  const response = await download(url);

  if (response.status !== 200) {
    logger.warn("listing_ai.source_photo_refused", { status: response.status, host: url.hostname });
    return null;
  }

  return catalogPhoto(response.bytes);
}

/** Attempt 0 (the automatic run) takes the first approach, so each paid attempt tries another. */
export function descriptionApproachFor(attempt: number): string | undefined {
  return DESCRIPTION_APPROACHES[attempt % DESCRIPTION_APPROACHES.length];
}

async function describe(
  provider: Provider,
  draft: DraftJob,
  textAttempt: number,
): Promise<Outcome> {
  const source = draft.productDescription.trim();
  const approach = descriptionApproachFor(textAttempt);

  if (source === "" || approach === undefined) {
    return { kind: "failed", reason: "generation_failed", usage: null };
  }

  const { value, usage } = await provider.description(source, approach);

  if (value === null) {
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  return { kind: "ready", result: { ...usage, description: value } };
}

async function referencesFor(
  database: Database,
  draft: DraftJob,
  supplierPhoto: Uint8Array,
): Promise<PhotoReference[]> {
  const earlier = await listEarlierListingAiPhotos(database, {
    tenantId: draft.tenantId,
    productId: draft.supplierProductId,
    photoPosition: draft.photoPosition,
    exceptId: draft.id,
  });
  const supplier: PhotoReference = {
    kind: "supplier",
    image: supplierPhoto,
    tooSimilarBelow:
      draft.photoPosition === COVER_POSITION
        ? COVER_TOO_SIMILAR_BELOW
        : SAME_SCENE_TOO_SIMILAR_BELOW,
  };
  const attempts = earlier.flatMap(({ image }): PhotoReference[] =>
    image === null
      ? []
      : [{ kind: "earlier_attempt", image, tooSimilarBelow: SAME_SCENE_TOO_SIMILAR_BELOW }],
  );
  return [supplier, ...attempts];
}

interface PhotoJob {
  readonly database: Database;
  readonly provider: Provider;
  readonly draft: DraftJob;
  readonly supplierPhoto: Photo;
}

/** Whether the covers paid in the last hour, or running ahead of this one, reached the limit. */
async function isCoverLimitReached(database: Database, draftId: string): Promise<boolean> {
  const since = new Date(Date.now() - HOUR_IN_MS);
  const paid = await countCoversPaidOrAhead(database, { draftId, since });

  if (paid < MAX_COVERS_PER_HOUR) {
    return false;
  }

  logger.warn("listing_ai.cover_hourly_limit", { draftId, paid, limit: MAX_COVERS_PER_HOUR });
  return true;
}

/**
 * The supplier photo's fingerprint, or none when we cannot measure it (damaged, or too large for
 * us): the image AI may still read it, so it must not cost the reseller her cover.
 */
async function supplierFingerprints(draft: DraftJob, supplierPhoto: Photo): Promise<string[]> {
  try {
    return [await coverFingerprint(supplierPhoto.bytes)];
  } catch (error) {
    logger.warn("listing_ai.supplier_photo_unmeasurable", {
      draftId: draft.id,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return [];
  }
}

type CheckAccess = Pick<Parameters<typeof checkSameProduct>[0], "apiKey" | "fetchImplementation">;

const REFUSALS_REPORTED_ELSEWHERE: ReadonlySet<ProviderRefusal> = new Set([
  "out_of_credit",
  "rate_limited",
]);

/**
 * Without the check no new cover is accepted, for any reseller, and each try still pays for its
 * photo: the team must hear that it is the check that is down, not the photo.
 */
function reportCheckUnavailable(error: unknown, draft: DraftJob): void {
  const provider = error instanceof ListingAiProviderError ? error : null;

  if (provider !== null && REFUSALS_REPORTED_ELSEWHERE.has(provider.refusal)) {
    return;
  }

  logger.error("listing_ai.cover_check_unavailable", {
    draftId: draft.id,
    tenantId: draft.tenantId,
    status: provider?.status,
    providerCode: provider?.errorCode.code,
    cause: error instanceof Error ? error.message : "unknown",
    reason:
      "A IA que confere se a capa mostra o mesmo produto não atendeu, e sem ela nenhuma capa nova é aceita. Confira na conta da IA de imagem se a chave pode usar o modelo de conferência.",
  });
}

async function checkCover(
  { draft, supplierPhoto }: PhotoJob,
  access: CheckAccess,
  image: Uint8Array,
): ReturnType<typeof checkSameProduct> {
  const aiPhoto = { bytes: image, mimeType: "image/png" };

  try {
    return await checkSameProduct({ ...access, supplierPhoto, aiPhoto });
  } catch (error) {
    reportCheckUnavailable(error, draft);
    throw error;
  }
}

/** The reseller's own cover: unlike the supplier's and every other reseller's, same product. */
async function photographCover(job: PhotoJob, access: CheckAccess): Promise<Outcome> {
  const { database, provider, draft, supplierPhoto } = job;
  const references = await referencesFor(database, draft, supplierPhoto.bytes);
  const supplierPrint = await supplierFingerprints(draft, supplierPhoto);
  const { cover, usage, error } = await makeDistinctCover({
    draftId: draft.id,
    scenes: coverScenes({
      tenantId: draft.tenantId,
      productId: draft.supplierProductId,
      draftId: draft.id,
      attempt: draft.attempt,
    }),
    generate: (scene) => provider.image(supplierPhoto, coverPrompt(scene)),
    // Read again on each try: other resellers' covers get ready during the minutes the AI takes.
    place: async (image) => {
      const covers = await listCoverFingerprints(database, draft.supplierProductId);
      return placedUnlike(image, [...supplierPrint, ...covers], seedFrom(draft.id));
    },
    check: (image) => checkCover(job, access, image),
    distinctness: async (image) =>
      (await photoDistinctness(
        { draftId: draft.id, references, difference: photoDifference },
        image,
        "cover",
      )) ?? Number.POSITIVE_INFINITY,
  });

  if (cover === null) {
    const reason = error === null ? "generation_failed" : failureOf(error, draft);
    return { kind: "failed", reason, usage };
  }

  const { image, fingerprint } = cover;
  return {
    kind: "ready",
    result: { ...usage, image, imageMimeType: "image/png", coverFingerprint: fingerprint },
  };
}

async function photographGallery(job: PhotoJob): Promise<Outcome> {
  const { database, provider, draft, supplierPhoto: reference } = job;
  const firstAngle = galleryAngleFor(draft.attempt);
  const { value, usage } = await photoUnlikeEarlier({
    draftId: draft.id,
    firstAngle,
    retryAngles: GALLERY_ANGLES.filter((angle) => angle !== firstAngle),
    references: await referencesFor(database, draft, reference.bytes),
    generate: (angle) => provider.image(reference, galleryPrompt(angle)),
    difference: photoDifference,
  });

  if (value === null) {
    return { kind: "failed", reason: "generation_failed", usage };
  }

  const image = await withoutAiMetadata(draft.id, value.image);

  if (image === null) {
    return { kind: "failed", reason: "generation_failed", usage };
  }

  return { kind: "ready", result: { ...usage, ...value, image } };
}

/**
 * The accepted photo goes to the marketplaces without what the image AI wrote into the file.
 * Null when it cannot be re-encoded: the original is never stored, and the caller keeps the usage.
 */
async function withoutAiMetadata(draftId: string, image: Uint8Array): Promise<Buffer | null> {
  try {
    return await withoutMetadata(image);
  } catch (error) {
    logger.warn("listing_ai.photo_metadata_unremovable", {
      draftId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

async function generate(
  dependencies: ListingAiDraftDependencies,
  draft: DraftJob,
  textAttempt = draft.attempt,
) {
  if (dependencies.keys === null) {
    logger.error("listing_ai.provider_not_configured", {
      draftId: draft.id,
      tenantId: draft.tenantId,
      kind: draft.kind,
      reason: "As chaves da IA dos anúncios não estão configuradas no robô.",
    });
    return { kind: "failed", reason: "not_configured", usage: null } satisfies Outcome;
  }

  const provider = createListingAiProvider(dependencies.keys, dependencies.fetchImplementation);

  if (draft.kind === "description") {
    return describe(provider, draft, textAttempt);
  }

  if (draft.kind === "title") {
    return writeListingTitle(dependencies.database, provider, draft, textAttempt);
  }

  return photograph(dependencies, provider, dependencies.keys.openAiApiKey, draft);
}

async function photograph(
  dependencies: ListingAiDraftDependencies,
  provider: Provider,
  openAiApiKey: string,
  draft: DraftJob,
): Promise<Outcome> {
  const { database } = dependencies;
  const isCover = draft.photoPosition === COVER_POSITION;

  if (isCover && (await isCoverLimitReached(database, draft.id))) {
    return { kind: "failed", reason: "rate_limited", usage: null };
  }

  const download = dependencies.downloadImage ?? downloadPublicImage(resolveHostWithDns);
  const supplierPhoto = await loadSourcePhoto(download, draft.sourceImageUrl);

  if (supplierPhoto === null) {
    return { kind: "failed", reason: "source_unavailable", usage: null };
  }

  const job: PhotoJob = { database, provider, draft, supplierPhoto };

  if (isCover) {
    const fetchImplementation = dependencies.fetchImplementation ?? fetch;
    return photographCover(job, { apiKey: openAiApiKey, fetchImplementation });
  }

  return photographGallery(job);
}

/** The team screens say which AI failed by what it does, never by the service name. */
const AI_LABELS: Record<ListingAiProviderError["provider"], string> = {
  DeepSeek: "IA de texto",
  OpenAI: "IA de imagem",
};

/**
 * No credit or a refused key stop every reseller until the team acts, so they are logged as
 * errors and land in the admin "Problemas" tab; anything else is a warning. The provider's own
 * error code and type go along, so the team can tell a credit from a rate limit.
 */
function failureOf(error: unknown, draft: DraftJob): ListingAiDraftFailure {
  const context = {
    draftId: draft.id,
    tenantId: draft.tenantId,
    kind: draft.kind,
    ...(error instanceof ListingAiProviderError
      ? {
          provider: error.provider,
          status: error.status,
          providerCode: error.errorCode.code,
          providerType: error.errorCode.type,
        }
      : {}),
  };

  if (error instanceof ListingAiProviderError && error.refusal === "out_of_credit") {
    logger.error("listing_ai.provider_out_of_credit", {
      ...context,
      reason: `IA sem crédito: a ${AI_LABELS[error.provider]} recusou. Recarregue a conta da ${AI_LABELS[error.provider]}.`,
    });
    return "out_of_credit";
  }

  if (error instanceof ListingAiProviderError && error.refusal === "key_refused") {
    logger.error("listing_ai.provider_key_refused", {
      ...context,
      reason: `A ${AI_LABELS[error.provider]} recusou a chave. Confira a chave no robô.`,
    });
    return "not_configured";
  }

  if (error instanceof ListingAiProviderError && error.refusal === "rate_limited") {
    logger.warn("listing_ai.provider_rate_limited", { ...context });
    return "rate_limited";
  }

  logger.warn("listing_ai.draft_failed", {
    ...context,
    reason: error instanceof Error ? error.message : "unknown",
  });
  return "generation_failed";
}

/**
 * Runs one attempt the web app already reserved. It can include a title correction before a
 * failure is shown to the reseller. Provider usage is recorded for completed calls.
 */
export function createListingAiDraftProcessor(dependencies: ListingAiDraftDependencies) {
  return async function processListingAiDraft(
    job: JobContext,
    textAttempt?: number,
  ): Promise<Outcome["kind"] | "gone"> {
    const { draftId } = listingAiDraftJobSchema.parse(job.data);
    const draft = await findListingAiDraftJob(dependencies.database, draftId);

    if (draft === undefined || draft.status !== "pending") {
      return "gone";
    }

    let outcome: Outcome;

    try {
      outcome = await generate(dependencies, draft, textAttempt);
    } catch (error) {
      const correction = error instanceof TitleCorrectionError ? error : null;
      outcome = {
        kind: "failed",
        reason: failureOf(correction === null ? error : correction.cause, draft),
        usage: correction?.usage ?? null,
      };
    }

    if (outcome.kind === "ready") {
      return await completeListingAiDraft(dependencies.database, draftId, outcome.result);
    }

    logger.info("listing_ai.draft_refused", { draftId, kind: draft.kind, reason: outcome.reason });
    await failListingAiDraft(dependencies.database, draftId, outcome);
    return "failed";
  };
}
