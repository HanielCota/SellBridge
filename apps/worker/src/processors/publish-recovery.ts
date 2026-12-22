import type { Database } from "@sellbridge/database";
import {
  failStalledPublications,
  findListingsHeldWithoutAiCredit,
  findStalePendingTargets,
  type StalePendingTarget,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { PublishListingJob } from "@sellbridge/shared/queues";
import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "./listing-ai-cover.ts";

/** Longer than every retry backoff of a publish job (5 + 10 + 20 + 40 s), with room to spare. */
const STALE_PENDING_MILLISECONDS = 10 * 60 * 1000;
/**
 * Longer than the slowest live publication: the rate limit wait happens before the claim, and
 * each of the three marketplace calls is bounded by 4 attempts of 15 s plus 3 waits of up to
 * 10 s (packages/marketplaces/src/http.ts), about 4.5 minutes in all.
 */
const STALLED_PUBLISHING_MILLISECONDS = 15 * 60 * 1000;

export const STALLED_PUBLISHING_REASON =
  "A publicação foi interrompida. Confira na loja se o anúncio foi criado antes de tentar de novo.";

export interface RecoveryJob {
  readonly data: PublishListingJob;
  /** Same stale state, same id: BullMQ ignores the copy if an earlier run already queued it. */
  readonly jobId: string;
}

export interface PublishRecoveryDependencies {
  readonly database: Database;
  readonly enqueue: (jobs: readonly RecoveryJob[]) => Promise<void>;
  readonly now?: () => Date;
}

export interface PublishRecoveryResult {
  readonly requeued: number;
  readonly failed: number;
  readonly heldWithoutCredit: number;
}

function millisecondsBefore(now: Date, milliseconds: number): Date {
  return new Date(now.getTime() - milliseconds);
}

function toRecoveryJob(target: StalePendingTarget): RecoveryJob {
  return {
    data: { tenantId: target.tenantId, listingTargetId: target.listingTargetId },
    jobId: `recover-${target.listingTargetId}-${target.updatedAt.getTime()}`,
  };
}

async function requeueStalePending(
  dependencies: PublishRecoveryDependencies,
  now: Date,
): Promise<number> {
  const stalePending = await findStalePendingTargets(
    dependencies.database,
    millisecondsBefore(now, STALE_PENDING_MILLISECONDS),
  );
  if (stalePending.length === 0) {
    return 0;
  }
  await dependencies.enqueue(stalePending.map(toRecoveryJob));
  return stalePending.length;
}

async function failStalledPublishing(
  dependencies: PublishRecoveryDependencies,
  now: Date,
): Promise<number> {
  const stalled = await failStalledPublications(
    dependencies.database,
    millisecondsBefore(now, STALLED_PUBLISHING_MILLISECONDS),
    STALLED_PUBLISHING_REASON,
  );
  // One line per target: support must see which listing may exist on the marketplace unsaved.
  for (const { tenantId, listingTargetId, storeId } of stalled) {
    logger.warn("listing.publication_stalled", {
      tenantId,
      listingTargetId,
      storeConnectionId: storeId,
      reason: STALLED_PUBLISHING_REASON,
    });
  }
  return stalled.length;
}

function heldListings(held: number): string {
  if (held === 1) {
    return "1 anúncio parado";
  }

  return `${held} anúncios parados`;
}

/**
 * One loud notice for the team while publications wait for AI covers the credit cannot pay for;
 * the count is in the message, which Problemas keeps up to date on its single row.
 */
async function reportListingsHeldWithoutCredit(database: Database): Promise<number> {
  const { creditRanOut, held } = await findListingsHeldWithoutAiCredit(database, [
    AI_COVER_WAITING_REASON,
    COVER_CHOICE_NEEDED_REASON,
  ]);

  if (creditRanOut && held > 0) {
    logger.error("listing_ai.listings_held_without_credit", {
      held,
      reason: `IA sem crédito: ${heldListings(held)} esperando a foto da capa. Depois de recarregar a conta da IA de imagem, cada revendedora toca em Gerar com a IA.`,
    });
  }

  return held;
}

/**
 * Safety net for the publish queue. Pending targets whose job never reached Redis are queued
 * again (the claim in the publish processor makes extra copies harmless); targets stuck in
 * "publishing" become errors, since retrying could list the product twice.
 */
export function createPublishRecoveryProcessor(dependencies: PublishRecoveryDependencies) {
  return async function recoverPublications(): Promise<PublishRecoveryResult> {
    const now = dependencies.now?.() ?? new Date();
    const requeued = await requeueStalePending(dependencies, now);
    const failed = await failStalledPublishing(dependencies, now);
    const heldWithoutCredit = await reportListingsHeldWithoutCredit(dependencies.database);
    if (requeued > 0 || failed > 0) {
      logger.warn("listing.publications_recovered", { requeued, failed });
    }
    return { requeued, failed, heldWithoutCredit };
  };
}
