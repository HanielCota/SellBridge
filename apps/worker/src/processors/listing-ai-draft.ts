import type { Database } from "@sellbridge/database";
import {
  completeListingAiDraft,
  failListingAiDraft,
  findListingAiDraftJob,
  type ListingAiDraftFailure,
  type ListingAiDraftUsage,
} from "@sellbridge/database/repositories";
import { downloadPublicImage, photoDifference, resolveHostWithDns } from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { hostnameWithoutBrackets, isNonPublicAddress } from "@sellbridge/shared/network-address";
import { listingAiDraftJobSchema } from "@sellbridge/shared/queues";
import type { JobContext } from "../lib/job-context.ts";
import {
  catalogPhoto,
  createListingAiProvider,
  ListingAiProviderError,
  type CameraAngle,
  type ListingAiProviderKeys,
  type PhotoRequest,
} from "../lib/listing-ai-provider.ts";
import { coverUnlikeSupplier } from "./listing-ai-cover-check.ts";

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

/**
 * The cover always goes on white from a turned angle, so it never repeats the supplier's
 * straight-on photo (decision of 04/12/2026); other photos keep their scene.
 */
const COVER_ANGLE: CameraAngle = "threeQuarter";

export function photoRequestFor(position: number, attempt: number): PhotoRequest {
  if (position === 0) {
    return { angle: COVER_ANGLE, whiteBackground: true };
  }

  return {
    angle: GALLERY_ANGLES[(attempt - 1) % GALLERY_ANGLES.length] ?? "front",
    whiteBackground: false,
  };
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

async function describe(provider: Provider, draft: DraftJob): Promise<Outcome> {
  const source = draft.productDescription.trim();
  const approach = descriptionApproachFor(draft.attempt);

  if (source === "" || approach === undefined) {
    return { kind: "failed", reason: "generation_failed", usage: null };
  }

  const { value, usage } = await provider.description(source, approach);

  if (value === null) {
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  return { kind: "ready", result: { ...usage, description: value } };
}

async function photograph(
  provider: Provider,
  download: DownloadImage,
  draft: DraftJob,
): Promise<Outcome> {
  const reference = await loadSourcePhoto(download, draft.sourceImageUrl);

  if (reference === null) {
    return { kind: "failed", reason: "source_unavailable", usage: null };
  }

  const photo = photoRequestFor(draft.photoPosition, draft.attempt);
  const { value, usage } =
    draft.photoPosition === 0
      ? await coverUnlikeSupplier({
          draftId: draft.id,
          firstAngle: photo.angle,
          generate: (angle) => provider.image(reference, { angle, whiteBackground: true }),
          differenceFromSupplier: (image) => photoDifference(reference.bytes, image),
        })
      : await provider.image(reference, photo);

  if (value === null) {
    return { kind: "failed", reason: "generation_failed", usage };
  }

  return { kind: "ready", result: { ...usage, ...value } };
}

async function generate(dependencies: ListingAiDraftDependencies, draft: DraftJob) {
  if (dependencies.keys === null) {
    return { kind: "failed", reason: "not_configured", usage: null } satisfies Outcome;
  }

  const provider = createListingAiProvider(dependencies.keys, dependencies.fetchImplementation);

  if (draft.kind === "description") {
    return describe(provider, draft);
  }

  const download = dependencies.downloadImage ?? downloadPublicImage(resolveHostWithDns);
  return photograph(provider, download, draft);
}

/**
 * No credit or a refused key stop every reseller until the team acts, so they are logged as
 * errors and land in the admin "Problemas" tab; anything else is a warning.
 */
function failureOf(error: unknown, draft: DraftJob): ListingAiDraftFailure {
  const context = { draftId: draft.id, tenantId: draft.tenantId, kind: draft.kind };

  if (error instanceof ListingAiProviderError && error.refusal === "out_of_credit") {
    logger.error("listing_ai.provider_out_of_credit", {
      ...context,
      provider: error.provider,
      reason: `A ${error.provider} recusou por falta de crédito. Recarregue a conta da IA.`,
    });
    return "out_of_credit";
  }

  if (error instanceof ListingAiProviderError && error.refusal === "key_refused") {
    logger.error("listing_ai.provider_key_refused", {
      ...context,
      provider: error.provider,
      status: error.status,
      reason: `A ${error.provider} recusou a chave da IA. Confira a chave no robô.`,
    });
    return "not_configured";
  }

  logger.warn("listing_ai.draft_failed", {
    ...context,
    reason: error instanceof Error ? error.message : "unknown",
  });
  return "generation_failed";
}

/**
 * Runs one attempt the web app already reserved. A failure frees the attempt and is shown to the
 * reseller; nothing is retried here, since every retry is paid.
 */
export function createListingAiDraftProcessor(dependencies: ListingAiDraftDependencies) {
  return async function processListingAiDraft(job: JobContext): Promise<Outcome["kind"] | "gone"> {
    const { draftId } = listingAiDraftJobSchema.parse(job.data);
    const draft = await findListingAiDraftJob(dependencies.database, draftId);

    if (draft === undefined || draft.status !== "pending") {
      return "gone";
    }

    let outcome: Outcome;

    try {
      outcome = await generate(dependencies, draft);
    } catch (error) {
      outcome = { kind: "failed", reason: failureOf(error, draft), usage: null };
    }

    if (outcome.kind === "ready") {
      await completeListingAiDraft(dependencies.database, draftId, outcome.result);
      return "ready";
    }

    logger.info("listing_ai.draft_refused", { draftId, kind: draft.kind, reason: outcome.reason });
    await failListingAiDraft(dependencies.database, draftId, outcome);
    return "failed";
  };
}
