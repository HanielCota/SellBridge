import {
  failListingAiDraft,
  findReadyListingAiPhotos,
  getSellableCatalogProduct,
  listListingAiDrafts,
  reserveAutomaticListingAiDraft,
  reserveListingAiDraft,
} from "@sellbridge/database/repositories";
import { AppError, conflictError, validationError } from "@sellbridge/shared/errors";
import { LISTING_AI_IMAGE_MODEL } from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { enqueueListingAiDraft } from "@/lib/server/queues";
import { type AutomaticDraft, automaticDraftsFor } from "./automatic-drafts";
import { COVER_POSITION } from "./cover";
import { summarizeListingAiDrafts } from "./draft-summary";
import { type ChosenAiPhoto, galleryWithAiPhotos } from "./listing-ai-gallery";

const REFUSALS = {
  limit_reached: "Esta capa já foi criada 3 vezes com IA. Escolha uma das versões.",
  already_running: "A IA ainda está criando esta capa. Aguarde alguns segundos.",
} as const;

/**
 * Reserves the next attempt on the cover and hands it to the worker. The cover is the only thing
 * the reseller can ask the AI to make again (decision of 22/12/2026).
 *
 * @throws AppError when the product is not sellable to the tenant, it has no photo, the three
 * attempts are used, one is still running, or the worker queue cannot take it (the attempt is
 * given back).
 */
export async function requestListingAiCoverForTenant(
  tenantId: string,
  productId: string,
): Promise<{ draftId: string }> {
  const product = await getSellableCatalogProduct(database, productId, tenantId);
  const sourceImageUrl = product.imageUrls[COVER_POSITION];

  if (sourceImageUrl === undefined) {
    throw validationError("Este produto está sem foto. Escolha outro produto para publicar.");
  }

  const reservation = await reserveListingAiDraft(database, {
    tenantId,
    supplierProductId: productId,
    kind: "photo",
    photoPosition: COVER_POSITION,
    model: LISTING_AI_IMAGE_MODEL,
    sourceImageUrl,
  });

  if (reservation.outcome !== "reserved") {
    throw conflictError(REFUSALS[reservation.outcome]);
  }

  try {
    await enqueueListingAiDraft({ draftId: reservation.id });
  } catch (error) {
    logger.error("listing_ai.enqueue_failed", { tenantId, draftId: reservation.id, error });
    await failListingAiDraft(database, reservation.id, { reason: "generation_failed" });
    throw new AppError(
      "EXTERNAL_PROVIDER",
      "Não deu para começar agora. Sua tentativa não foi gasta, tente de novo em instantes.",
      { cause: error },
    );
  }

  logger.info("listing_ai.draft_requested", {
    tenantId,
    kind: "photo",
    position: COVER_POSITION,
    attempt: reservation.attempt,
  });
  return { draftId: reservation.id };
}

async function startAutomaticDraft(
  tenantId: string,
  productId: string,
  draft: AutomaticDraft,
): Promise<boolean> {
  const reservation = await reserveAutomaticListingAiDraft(database, {
    tenantId,
    supplierProductId: productId,
    kind: draft.kind,
    photoPosition: draft.position,
    model: draft.model,
    sourceImageUrl: draft.sourceImageUrl,
  });

  if (reservation.outcome !== "reserved") {
    return false;
  }

  try {
    await enqueueListingAiDraft({ draftId: reservation.id });
  } catch (error) {
    logger.error("listing_ai.automatic_enqueue_failed", {
      tenantId,
      draftId: reservation.id,
      error,
    });
    await failListingAiDraft(database, reservation.id, { reason: "generation_failed" });
    return false;
  }

  logger.info("listing_ai.automatic_draft_requested", {
    tenantId,
    kind: draft.kind,
    position: draft.position,
  });
  return true;
}

/**
 * Starts the free automatic AI runs on a product (the cover and the description, decision of
 * 04/12/2026), once ever per reseller; opening the screen again finds the earlier runs and starts
 * nothing.
 *
 * @returns How many runs started now.
 * @throws AppError when the product is not sellable to the tenant.
 */
export async function startAutomaticListingAiDraftsForTenant(
  tenantId: string,
  productId: string,
): Promise<{ started: number }> {
  const product = await getSellableCatalogProduct(database, productId, tenantId);
  const results = await Promise.all(
    automaticDraftsFor(product).map((draft) => startAutomaticDraft(tenantId, productId, draft)),
  );
  return { started: results.filter(Boolean).length };
}

/** What the AI made for this reseller on one product, grouped by photo. */
export async function listingAiDraftsForTenant(tenantId: string, productId: string) {
  await getSellableCatalogProduct(database, productId, tenantId);
  return summarizeListingAiDrafts(await listListingAiDrafts(database, tenantId, productId));
}

/**
 * The gallery to publish with the AI photos the reseller chose; null keeps the supplier's.
 *
 * @throws AppError (validation) when a chosen photo is not a finished photo of this reseller for
 * this product and place.
 */
export async function galleryForChosenAiPhotos(
  tenantId: string,
  product: { id: string; imageUrls: readonly string[] },
  chosen: readonly ChosenAiPhoto[],
): Promise<string[] | null> {
  if (chosen.length === 0) {
    return null;
  }

  const ready = await findReadyListingAiPhotos(database, {
    tenantId,
    productId: product.id,
    ids: chosen.map(({ draftId }) => draftId),
  });
  const positionById = new Map(ready.map(({ id, photoPosition }) => [id, photoPosition]));

  if (chosen.some(({ draftId, position }) => positionById.get(draftId) !== position)) {
    throw validationError(
      "Uma das fotos da IA não está pronta ou não é deste produto. Recarregue a página.",
    );
  }

  return galleryWithAiPhotos(product.imageUrls, chosen, environment.APP_URL);
}
