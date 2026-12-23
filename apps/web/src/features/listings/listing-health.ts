import type { ListingOverviewRow, ListingStoreStatus } from "@sellbridge/database/repositories";
import {
  unavailableListingLabel,
  unavailableListingMessage,
} from "@sellbridge/shared/catalog-availability";
import { AI_COVER_WAITING_REASON, isCoverChoiceNeeded } from "@sellbridge/shared/listing-ai";
import { LISTING_PAUSE_REASON_LABELS } from "@sellbridge/shared/listing-pause-reasons";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { LISTING_STATUS_LABELS } from "@sellbridge/shared/schemas";
import { currentShopeeRefusal } from "@sellbridge/shared/shopee-attributes";

export type ListingHealthTone = "live" | "error" | "attention" | "busy" | "paused";

/** The one line a card shows about a listing: what matters most right now. */
export interface ListingHealth {
  tone: ListingHealthTone;
  label: string;
  /** Why it is not live, or what a live store did not take, when the marketplace said so. */
  reason: string | null;
}

type StoreStatus = ListingStoreStatus["status"];

function storesWith(
  stores: readonly ListingStoreStatus[],
  statuses: readonly StoreStatus[],
): ListingStoreStatus[] {
  return stores.filter((store) => statuses.includes(store.status));
}

/** "na Loja X" for a single store, "em 3 lojas" otherwise. */
function whereLabel(stores: readonly ListingStoreStatus[]): string {
  const [onlyStore] = stores;
  if (stores.length === 1 && onlyStore) {
    return `na ${onlyStore.storeName}`;
  }
  return `em ${stores.length} lojas`;
}

/** The card status of a publication whose automatic AI cover stopped (decision of 21/12/2026). */
export const COVER_WAITING_LABEL = "Esperando a capa";
/** The stored reason names only the AI; the card also offers the reseller's own photo. */
export const COVER_WAITING_REASON =
  "A capa feita pela IA não ficou pronta, por isso o anúncio não foi ao ar. Tente de novo ou envie uma foto sua.";

/** A store still waiting for its AI cover, which the worker retries by itself. */
function isMakingCover(store: ListingStoreStatus): boolean {
  return store.status === "pending" && store.errorReason === AI_COVER_WAITING_REASON;
}

/** The card status of a listing paused because its price no longer covers the cost and fees. */
const LOSING_MONEY_LABEL = "Dando prejuízo";

/** Why the stores are paused; a price that no longer pays comes first, since it needs action. */
function pauseReasonLabel(paused: readonly ListingStoreStatus[]): string | null {
  const store =
    paused.find(({ pauseReason }) => pauseReason === "price_below_floor") ??
    paused.find(({ pauseReason }) => pauseReason !== null);
  const reason = store?.pauseReason ?? null;
  return reason === null ? null : LISTING_PAUSE_REASON_LABELS[reason];
}

/**
 * Why the marketplace refused the last stock or price update of a selling store: the card still
 * reads as live, but what it sells there may be out of date. The store is named only when the
 * listing has several, since the status line above already names a single one.
 */
function refusedUpdateReason(stores: readonly ListingStoreStatus[]): string | null {
  const store = stores.find(({ syncError }) => syncError !== null);
  if (store === undefined || store.syncError === null) {
    return null;
  }
  if (stores.length === 1) {
    return store.syncError;
  }
  return `${store.storeName}: ${store.syncError}`;
}

const RECONNECT_REASON = "Reconecte a loja para voltar a vender este produto.";

/** "Loja X desconectada" for a single store, "3 lojas desconectadas" otherwise. */
function disconnectedLabel(stores: readonly ListingStoreStatus[]): string {
  const [onlyStore] = stores;
  if (stores.length === 1 && onlyStore) {
    return `${onlyStore.storeName} desconectada`;
  }
  return `${stores.length} lojas desconectadas`;
}

/** Whether a store of the listing was disconnected, so reconnecting it is the way back. */
export function hasDisconnectedStore(row: ListingOverviewRow): boolean {
  return row.stores.some((store) => store.storeDisconnected && !store.closed);
}

/** The card status of a publication SellBridge ended before it went out. */
const CLOSED_LABEL = "Encerrado";

/** One store's status in words; an ended publication is not an error to fix. */
export function storeStatusLabel(store: ListingStoreStatus): string {
  return store.closed ? CLOSED_LABEL : LISTING_STATUS_LABELS[store.status];
}

/**
 * An ended publication first: nothing brings it back. Then problems: a product the supplier no longer offers (whatever the stores say, it is the
 * cause), a disconnected store (nothing on it syncs until it is reconnected), a failed store, a supplier out of stock, then work in progress and pauses. Only when
 * nothing needs attention does the card say where the product is live.
 */
export function listingHealth(row: ListingOverviewRow): ListingHealth {
  if (isBeingDeleted(row)) {
    return { tone: "busy", label: "Excluindo da loja", reason: null };
  }
  const health = publicationHealth(row);
  const removalError = row.stores.find((store) => store.removalError !== null)?.removalError;
  if (removalError) {
    return { ...health, reason: `Não foi excluída: ${removalError}` };
  }
  return health;
}

function publicationHealth(row: ListingOverviewRow): ListingHealth {
  const closed = row.stores.filter((store) => store.closed);
  if (closed.length === 0) {
    return openPublicationHealth(row);
  }
  const open = row.stores.filter((store) => !store.closed);
  if (open.length === 0) {
    return { tone: "error", label: CLOSED_LABEL, reason: CLOSED_LISTING_REASON };
  }
  // The other stores still sell, so the card speaks for them.
  const health = openPublicationHealth({ ...row, stores: open });
  const closedNote = `${CLOSED_LABEL} ${whereLabel(closed)}. Para vender lá, publique de novo pelo Catálogo.`;
  return { ...health, reason: health.reason ?? closedNote };
}

function openPublicationHealth(row: ListingOverviewRow): ListingHealth {
  if (row.unavailable !== null) {
    return {
      tone: "attention",
      label: unavailableListingLabel(row.unavailable),
      reason: unavailableListingMessage(row.unavailable),
    };
  }
  const disconnected = row.stores.filter((store) => store.storeDisconnected);
  if (disconnected.length > 0) {
    return {
      tone: "attention",
      label: disconnectedLabel(disconnected),
      reason: RECONNECT_REASON,
    };
  }
  const failed = storesWith(row.stores, ["error"]);
  // The AI cover stopped: nothing retries until the reseller asks for it again.
  if (failed.some((store) => isCoverChoiceNeeded(store.errorReason))) {
    return { tone: "error", label: COVER_WAITING_LABEL, reason: COVER_WAITING_REASON };
  }
  if (failed.length > 0) {
    const reason = currentShopeeRefusal(
      failed.find((store) => store.errorReason !== null)?.errorReason ?? null,
    );
    return { tone: "error", label: `Não publicado ${whereLabel(failed)}`, reason };
  }
  if (row.stock <= 0) {
    return { tone: "attention", label: "Sem estoque no fornecedor", reason: null };
  }
  const inProgress = storesWith(row.stores, ["pending", "publishing"]);
  if (inProgress.length > 0 && inProgress.every(isMakingCover)) {
    return { tone: "busy", label: "Fazendo a capa", reason: AI_COVER_WAITING_REASON };
  }
  if (inProgress.length > 0) {
    return { tone: "busy", label: `Publicando ${whereLabel(inProgress)}`, reason: null };
  }
  const paused = storesWith(row.stores, ["paused"]);
  // A price that no longer pays needs the reseller, so it reads as a stop, not a calm pause.
  if (paused.some(({ pauseReason }) => pauseReason === "price_below_floor")) {
    return {
      tone: "attention",
      label: LOSING_MONEY_LABEL,
      reason: LISTING_PAUSE_REASON_LABELS.price_below_floor,
    };
  }
  if (paused.length > 0) {
    return {
      tone: "paused",
      label: `Pausado ${whereLabel(paused)}`,
      reason: refusedUpdateReason(row.stores) ?? pauseReasonLabel(paused),
    };
  }
  return {
    tone: "live",
    label: `No ar ${whereLabel(row.stores)}`,
    reason: refusedUpdateReason(row.stores),
  };
}

/** The reseller deleted it: the worker is ending it on the marketplace. */
export function isBeingDeleted(row: Pick<ListingOverviewRow, "stores">): boolean {
  return row.stores.some((store) => store.removing);
}

/** The listing's state as one color: running, paused by the seller, or blocked by a problem. */
export type ListingRunState = "live" | "paused" | "off" | "busy";

const RUN_STATES: Record<ListingHealthTone, ListingRunState> = {
  live: "live",
  paused: "paused",
  busy: "busy",
  error: "off",
  attention: "off",
};

/** A failed store or a supplier out of stock both keep the product off, whatever was chosen. */
export function listingRunState(row: ListingOverviewRow): ListingRunState {
  return RUN_STATES[listingHealth(row).tone];
}

/** The word a card shows for its state: a listing no store took reads as never published. */
export type ListingNamedState = ListingRunState | "failed" | "removing" | "closed";

/**
 * The state the card names. A live or paused listing the supplier's catalog stops is paused by
 * the rule, not broken: it reads "Pausado", like the tab that counts it, while keeping the
 * problem's color. A refused one reads "Não publicado", never "Desativado" (which sounds like the
 * reseller turned it off); one only queued keeps its run state.
 */
export function listingNamedState(row: ListingOverviewRow): ListingNamedState {
  if (isBeingDeleted(row)) {
    return "removing";
  }
  if (row.stores.length > 0 && row.stores.every((store) => store.closed)) {
    return "closed";
  }
  const countsAsPaused = storesWith(row.stores, ["published", "paused"]).length > 0;
  if (row.unavailable !== null && countsAsPaused) {
    return "paused";
  }
  if (listingHealth(row).tone === "error") {
    return "failed";
  }
  return listingRunState(row);
}
