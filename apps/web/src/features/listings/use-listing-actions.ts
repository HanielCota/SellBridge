import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { type CacheSnapshot, restoreQueries, snapshotQueries } from "@/lib/optimistic";
import {
  notifySupplierOfRefusalFn,
  resendDescriptions,
  retitleAndRetryListingFn,
  retryListings,
  setListingsPausedFn,
  updateListingPriceFn,
} from "./listings.functions";
import { deleteListingsFn, undoListingDeletionFn } from "./listing-removal.functions";
import { LISTING_REMOVAL_UNDO_WINDOW_IN_MS } from "@sellbridge/shared/schemas";
import { heldBelowPriceFloor } from "./resume-messages";
import { bannedLeftOutOfRetry } from "./retry-messages";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function showError(error: unknown) {
  toast.error(errorMessage(error), { id: "action-error" });
}

type ListingsPage = { items: ListingOverviewRow[] };

/**
 * Applies a change to every cached listings page right away and returns how to undo it,
 * so pause and price edits show instantly and roll back if the server refuses.
 */
async function patchListings(
  queryClient: QueryClient,
  listingIds: readonly string[],
  patch: (row: ListingOverviewRow) => ListingOverviewRow,
): Promise<CacheSnapshot<ListingsPage>> {
  const snapshot = await snapshotQueries<ListingsPage>(queryClient, ["listings"]);
  const ids = new Set(listingIds);
  // Other caches share the "listings" prefix (e.g. the nav counters); only pages have items.
  queryClient.setQueriesData<ListingsPage>({ queryKey: ["listings"] }, (page) =>
    page && Array.isArray(page.items)
      ? { ...page, items: page.items.map((row) => (ids.has(row.listingId) ? patch(row) : row)) }
      : page,
  );
  return snapshot;
}

function withPaused(row: ListingOverviewRow, paused: boolean): ListingOverviewRow {
  const from = paused ? "published" : "paused";
  const to = paused ? "paused" : "published";
  return {
    ...row,
    stores: row.stores.map((store) => (store.status === from ? { ...store, status: to } : store)),
  };
}

function useRefreshListings() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["listings"] });
}

/** Retry, pause and resume for one or many listings, with the feedback toasts. */
export function useBulkListingActions(onDone?: () => void) {
  const refresh = useRefreshListings();
  const queryClient = useQueryClient();

  const retry = useMutation({
    mutationFn: (listingIds: string[]) => retryListings({ data: { listingIds } }),
    onSuccess: async ({ retried, bannedLeftOut }) => {
      if (retried > 0) {
        toast.success("Publicando de novo. Acompanhe em Publicações.");
      }
      if (bannedLeftOut > 0) {
        toast.warning(bannedLeftOutOfRetry(bannedLeftOut));
      }
      if (retried === 0 && bannedLeftOut === 0) {
        toast.success("Nenhuma publicação com erro");
      }
      await refresh();
      onDone?.();
    },
    onError: showError,
  });

  const pause = useMutation({
    mutationFn: (input: { listingIds: string[]; paused: boolean }) =>
      setListingsPausedFn({ data: input }),
    onMutate: (input) =>
      patchListings(queryClient, input.listingIds, (row) => withPaused(row, input.paused)),
    onError: (error, _input, snapshot) => {
      restoreQueries(queryClient, snapshot);
      showError(error);
    },
    onSuccess: async ({ changed, held }, { paused }) => {
      const stores = plural(changed, "loja", "lojas");
      if (changed > 0) {
        toast.success(paused ? `Pausado em ${stores}` : `Reativado em ${stores}`);
      }
      if (changed === 0 && held === 0) {
        toast.info("Nenhuma publicação mudou de status.");
      }
      if (held > 0) {
        toast.warning(heldBelowPriceFloor(held));
      }
      await refresh();
      onDone?.();
    },
  });

  return {
    retry,
    pause,
    isPending: retry.isPending || pause.isPending,
  };
}

function withRemoving(row: ListingOverviewRow, removing: boolean): ListingOverviewRow {
  return { ...row, stores: row.stores.map((store) => ({ ...store, removing })) };
}

/** A deleted listing's title for the refusal toast; the id only stands in when it is not shown. */
function titleOf(rows: readonly Pick<ListingOverviewRow, "listingId" | "title">[], id: string) {
  return rows.find((row) => row.listingId === id)?.title ?? "Uma publicação";
}

/** "Desfazer" on the deletion toast: brings the publications back before they reach the store. */
function useUndoDeletion() {
  const refresh = useRefreshListings();
  return useMutation({
    mutationFn: (listingIds: string[]) => undoListingDeletionFn({ data: { listingIds } }),
    onSuccess: async ({ kept }) => {
      toast.success(
        kept.length === 1
          ? "Exclusão desfeita. A publicação continua como estava."
          : `Exclusão desfeita. As ${kept.length} publicações continuam como estavam.`,
      );
      await refresh();
    },
    onError: showError,
  });
}

/**
 * "Excluir" for one publication or a selection: the cards read "Excluindo…" at once, the toast
 * offers "Desfazer" while the store has not been asked yet, and each refused publication is named
 * with the reason.
 */
export function useDeleteListings(
  rows: readonly Pick<ListingOverviewRow, "listingId" | "title">[],
  onDone: () => void,
) {
  const refresh = useRefreshListings();
  const queryClient = useQueryClient();
  const undo = useUndoDeletion();
  return useMutation({
    mutationFn: (listingIds: string[]) => deleteListingsFn({ data: { listingIds } }),
    onMutate: (listingIds) =>
      patchListings(queryClient, listingIds, (row) => withRemoving(row, true)),
    onError: (error, _listingIds, snapshot) => {
      restoreQueries(queryClient, snapshot);
      showError(error);
    },
    onSuccess: async ({ requested, refused }) => {
      onDone();
      if (requested.length > 0) {
        toast.success(`Excluindo ${plural(requested.length, "publicação", "publicações")}…`, {
          description:
            requested.length === 1
              ? "Ela sai da loja em alguns segundos."
              : "Elas saem das lojas em alguns segundos.",
          duration: LISTING_REMOVAL_UNDO_WINDOW_IN_MS,
          action: { label: "Desfazer", onClick: () => undo.mutate(requested) },
        });
      }
      for (const refusal of refused) {
        toast.warning(`Não excluída: ${titleOf(rows, refusal.listingId)}`, {
          description: refusal.reason,
          duration: 12_000,
        });
      }
      await refresh();
    },
  });
}

/** "Reenviar descrição" of a live listing whose description the marketplace refused (13.b). */
export function useResendDescription() {
  const refresh = useRefreshListings();
  return useMutation({
    mutationFn: (listingId: string) => resendDescriptions({ data: { listingIds: [listingId] } }),
    onSuccess: async ({ resent }) => {
      toast.success(
        resent > 0 ? "Descrição reenviada para o marketplace" : "Nenhuma descrição pendente",
      );
      await refresh();
    },
    onError: showError,
  });
}

/** "Corrigir título": saves the new title of a refused listing and publishes it again. */
export function useRetitleListing(onSaved: () => void) {
  const refresh = useRefreshListings();
  return useMutation({
    mutationFn: (input: { listingId: string; title: string }) =>
      retitleAndRetryListingFn({ data: input }),
    onSuccess: async ({ retried }) => {
      toast.success(
        retried > 0
          ? "Título corrigido. Estamos publicando de novo."
          : "Título corrigido. Toque em Tentar de novo para publicar.",
      );
      await refresh();
      onSaved();
    },
    onError: showError,
  });
}

export function useUpdatePrice(onSaved: () => void) {
  const refresh = useRefreshListings();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { listingId: string; priceCents: number }) =>
      updateListingPriceFn({ data: input }),
    onMutate: (input) =>
      patchListings(queryClient, [input.listingId], (row) => ({
        ...row,
        priceCents: input.priceCents,
      })),
    onError: (error, _input, snapshot) => {
      restoreQueries(queryClient, snapshot);
      showError(error);
    },
    onSuccess: async () => {
      toast.success("Preço atualizado. As lojas recebem o novo valor em instantes.");
      await refresh();
      onSaved();
    },
  });
}

/** "Avisar o fornecedor": sends the supplier what its catalog lacks, then shows it was told. */
export function useNotifySupplier() {
  const refresh = useRefreshListings();
  return useMutation({
    mutationFn: (listingId: string) => notifySupplierOfRefusalFn({ data: { listingId } }),
    onSuccess: async () => {
      toast.success(
        "Fornecedor avisado. Quando ele corrigir o cadastro, clique em Tentar de novo.",
      );
      await refresh();
    },
    onError: showError,
  });
}
