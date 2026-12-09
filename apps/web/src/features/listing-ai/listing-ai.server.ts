import {
  failListingAiDraft,
  findReadyListingAiPhotos,
  getSellableCatalogProduct,
  listListingAiDrafts,
  type ListingAiDraftKind,
  reserveAutomaticListingAiDraft,
  reserveListingAiDraft,
} from "@sellbridge/database/repositories";
import { AppError, conflictError, validationError } from "@sellbridge/shared/errors";
import {
  LISTING_AI_DESCRIPTION_MODEL,
  LISTING_AI_IMAGE_MODEL,
} from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { enqueueListingAiDraft } from "@/lib/server/queues";
import { type AutomaticDraft, automaticDraftsFor } from "./automatic-drafts";
import { summarizeListingAiDrafts } from "./draft-summary";
import { type ChosenAiPhoto, galleryWithAiPhotos } from "./listing-ai-gallery";

export interface ListingAiDraftRequest {
  productId: string;
  kind: ListingAiDraftKind;
  /** The supplier photo to recreate (0 = cover); ignored for the description and the title. */
  position: number;
}

async function sourceOf(tenantId: string, request: ListingAiDraftRequest) {
  const product = await getSellableCatalogProduct(database, request.productId, tenantId);

  if (request.kind === "title") {
    if (product.title.trim() === "") {
      throw validationError("Este produto não tem título para a IA reescrever.");
    }

    return { position: 0, sourceImageUrl: null, model: LISTING_AI_DESCRIPTION_MODEL };
  }

  if (request.kind === "description") {
    if (product.description.trim() === "") {
      throw validationError("Este produto não tem descrição para a IA reescrever.");
    }

    return { position: 0, sourceImageUrl: null, model: LISTING_AI_DESCRIPTION_MODEL };
  }

  const sourceImageUrl = product.imageUrls[request.position];

  if (sourceImageUrl === undefined) {
    throw validationError("Esta foto não está mais no produto. Recarregue a página.");
  }

  return { position: request.position, sourceImageUrl, model: LISTING_AI_IMAGE_MODEL };
}

const REFUSALS = {
  limit_reached: {
    photo:
      "Esta foto já foi criada 3 vezes com IA. Escolha uma das versões ou use a do fornecedor.",
    description:
      "A descrição já foi criada 3 vezes com IA. Escolha uma das versões ou use a do fornecedor.",
    title: "O título já foi criado 3 vezes com IA. Escolha uma das versões ou escreva o seu.",
  },
  already_running: {
    photo: "A IA ainda está criando esta foto. Aguarde alguns segundos.",
    description: "A IA ainda está escrevendo a descrição. Aguarde alguns segundos.",
    title: "A IA ainda está escrevendo o título. Aguarde alguns segundos.",
  },
} as const;

/**
 * Reserves the next attempt on one photo, the description or the title and hands it to the worker.
 *
 * @throws AppError when the product is not sellable to the tenant, the photo is gone, the three
 * attempts are used, one is still running, or the worker queue cannot take it (the attempt is
 * given back).
 */
export async function requestListingAiDraftForTenant(
  tenantId: string,
  request: ListingAiDraftRequest,
): Promise<{ draftId: string }> {
  const source = await sourceOf(tenantId, request);
  const reservation = await reserveListingAiDraft(database, {
    tenantId,
    supplierProductId: request.productId,
    kind: request.kind,
    photoPosition: source.position,
    model: source.model,
    sourceImageUrl: source.sourceImageUrl,
  });

  if (reservation.outcome !== "reserved") {
    throw conflictError(REFUSALS[reservation.outcome][request.kind]);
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
    kind: request.kind,
    position: source.position,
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
