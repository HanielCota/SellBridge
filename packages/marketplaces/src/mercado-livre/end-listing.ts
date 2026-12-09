import { isAppError } from "@sellbridge/shared/errors";
import { z } from "zod";
import { marketplaceError } from "../errors.ts";
import type { EndedListing, EndListingRequest, StoreCredentials } from "../types.ts";
import { type MercadoLivreContext, requestJson } from "./client.ts";
import { itemStateSchema } from "./schemas.ts";

const CLOSED_STATUS = "closed";
const DELETED_SUB_STATUS = "deleted";
/** An item removed by moderation: the docs say to send only the delete, without closing first. */
const UNDER_REVIEW_STATUS = "under_review";
const FORBIDDEN_SUB_STATUS = "forbidden";
const NOT_FOUND_STATUS = 404;
/** "item optimistic locking error": the close has not settled yet; the docs say to wait and retry. */
const OPTIMISTIC_LOCK_STATUS = 409;

type ItemState = z.output<typeof itemStateSchema>;

function hasHttpStatus(error: unknown, status: number): boolean {
  return isAppError(error) && error.details.status === status;
}

async function readItemState(
  context: MercadoLivreContext,
  store: StoreCredentials,
  externalId: string,
): Promise<ItemState | null> {
  try {
    return await requestJson(context, {
      schema: itemStateSchema,
      path: `/items/${encodeURIComponent(externalId)}`,
      init: { accessToken: store.accessToken },
    });
  } catch (error) {
    if (hasHttpStatus(error, NOT_FOUND_STATUS)) {
      return null;
    }
    throw error;
  }
}

async function changeItem(
  context: MercadoLivreContext,
  request: { store: StoreCredentials; externalId: string; body: Record<string, string> },
): Promise<void> {
  await requestJson(context, {
    schema: z.unknown(),
    path: `/items/${encodeURIComponent(request.externalId)}`,
    init: {
      method: "PUT",
      accessToken: request.store.accessToken,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.body),
    },
  });
}

function mustCloseFirst(item: ItemState): boolean {
  if (item.status === CLOSED_STATUS) {
    return false;
  }
  const subStatus = item.sub_status ?? [];
  return item.status !== UNDER_REVIEW_STATUS || !subStatus.includes(FORBIDDEN_SUB_STATUS);
}

async function deleteClosedItem(
  context: MercadoLivreContext,
  store: StoreCredentials,
  externalId: string,
): Promise<void> {
  try {
    await changeItem(context, { store, externalId, body: { deleted: "true" } });
  } catch (error) {
    if (hasHttpStatus(error, OPTIMISTIC_LOCK_STATUS)) {
      throw marketplaceError(
        "O Mercado Livre ainda está encerrando o anúncio. A exclusão será tentada de novo em instantes.",
        { retryable: true, status: OPTIMISTIC_LOCK_STATUS, cause: error },
      );
    }
    throw error;
  }
}

/**
 * Ends a Mercado Livre item for good, in the two steps of the official docs: close it
 * (`status: "closed"`), then delete it (`deleted: "true"`). A closed item never reopens.
 */
export async function endMercadoLivreListing(
  context: MercadoLivreContext,
  store: StoreCredentials,
  request: EndListingRequest,
): Promise<EndedListing> {
  const item = await readItemState(context, store, request.externalId);
  if (item === null || (item.sub_status ?? []).includes(DELETED_SUB_STATUS)) {
    return "already_gone";
  }
  if (mustCloseFirst(item)) {
    await changeItem(context, {
      store,
      externalId: request.externalId,
      body: { status: CLOSED_STATUS },
    });
  }
  await deleteClosedItem(context, store, request.externalId);
  return "deleted";
}
