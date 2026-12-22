import { getShopeeGroupTargets, type TargetForPublishing } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { UnrecoverableError } from "bullmq";
import { isFailureWithoutCredit } from "@sellbridge/shared/listing-ai";
import {
  AI_COVER_WAITING_REASON,
  COVER_CHOICE_NEEDED_REASON,
  prepareAiCover,
} from "./listing-ai-cover.ts";
import { holdUntilAiText } from "./listing-ai-text.ts";
import { recordPreparationFailure } from "@sellbridge/database/repositories/listings";
import { type PublishDependencies, type PublishOutcome } from "./publication-policy.ts";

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
  rows: readonly TargetForPublishing[],
): Promise<CoverGate> {
  const gates = await Promise.all(rows.map((row) => coverGate(dependencies, row)));
  return (
    gates.find(({ kind }) => kind === "held") ??
    gates.find(({ kind }) => kind === "waiting") ??
    COVER_READY
  );
}

/**
 * Keeps a publication back until its AI cover exists (decision of 07/12/2026): it stays pending,
 * so the publish recovery sweep runs it again, and it is logged once when it starts waiting. Once
 * the AI gave up it stops as "Esperando a capa" until the reseller asks again (21/12/2026).
 */
/** A lack of credit is already one alert for the team; only the AI failing on a photo is a problem. */
function logCoverStopped(context: { readonly cause: string | null } & Record<string, unknown>) {
  if (isFailureWithoutCredit(context.cause)) {
    logger.warn("listing_ai.cover_stopped_without_credit", {
      ...context,
      reason: "A IA ficou sem crédito por horas; o anúncio espera a revendedora pedir de novo.",
    });
    return;
  }

  logger.error("listing_ai.cover_gave_up", {
    ...context,
    reason: "A IA falhou várias vezes na foto da capa; o anúncio não foi publicado.",
  });
}

async function holdForCover(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
  rows: readonly TargetForPublishing[],
  gate: Exclude<CoverGate, { kind: "go" }>,
): Promise<PublishOutcome> {
  const context = {
    tenantId: row.target.tenantId,
    listingTargetId: row.target.id,
    listingId: row.listing.id,
    cause: gate.cause,
  };

  if (gate.kind === "held") {
    logCoverStopped(context);
    await recordPreparationFailure(dependencies.database, rows, COVER_CHOICE_NEEDED_REASON, true);
    throw new UnrecoverableError(COVER_CHOICE_NEEDED_REASON);
  }

  if (row.target.errorReason !== AI_COVER_WAITING_REASON) {
    logger.warn("listing_ai.cover_waiting", context);
  }

  await recordPreparationFailure(dependencies.database, rows, AI_COVER_WAITING_REASON, false);
  return "waiting_for_cover";
}

/**
 * Holds a publication (or a whole Shopee group, which goes out as one item) until the AI wrote
 * its text and made its cover; null when it may go out.
 */
export async function holdUntilAiReady(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
  groupId: string | null,
): Promise<PublishOutcome | null> {
  const { tenantId } = row.target;
  const rows =
    groupId === null
      ? [row]
      : await getShopeeGroupTargets(dependencies.database, tenantId, groupId);
  // Older workers could stop only one variant before the claim. Finish the remaining
  // pending variants once so a single group retry can restart them together.
  const stopped = rows.find(({ target }) => target.status === "error");
  if (stopped) {
    await recordPreparationFailure(
      dependencies.database,
      rows,
      stopped.target.errorReason ??
        "Uma variação não pôde ser publicada. Tente publicar o grupo de novo.",
      true,
    );
    return "not_pending";
  }
  if (
    rows.some(({ target }) => target.status !== "pending" || target.removalRequestedAt !== null)
  ) {
    return "not_pending";
  }
  if (row.listing.useApprovedContent) return null;
  const textHold = await holdUntilAiText(dependencies.database, dependencies.aiText, rows, row);

  if (textHold !== null) {
    return textHold;
  }

  const gate =
    groupId === null
      ? await coverGate(dependencies, row)
      : await groupCoverGate(dependencies, rows);

  if (gate.kind === "go") {
    return null;
  }

  return holdForCover(dependencies, row, rows, gate);
}
