import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRemoveListing } from "@/features/listings/use-listing-actions";

type RemovedListing = Pick<ListingOverviewRow, "listingId" | "title" | "stores">;

/**
 * Stores where the publication is off the marketplace: the only ones the removal takes. A store
 * whose item creation is in doubt stays, since the item may be live there.
 */
export function storesOffMarketplace(listing: Pick<ListingOverviewRow, "stores">) {
  return listing.stores.filter((store) => store.status === "error" && !store.creationInDoubt);
}

function namesOf(stores: readonly { storeName: string }[]): string {
  return stores.map((store) => store.storeName).join(", ");
}

function RemovalDetails({ listing }: { listing: RemovedListing }) {
  const removed = storesOffMarketplace(listing);
  const removedIds = new Set(removed.map((store) => store.id));
  const kept = listing.stores.filter((store) => !removedIds.has(store.id));
  const reason = removed.find((store) => store.errorReason !== null)?.errorReason ?? null;
  return (
    <div className="grid gap-4 text-sm">
      {reason === null ? null : (
        <div className="rounded-xl bg-destructive/10 px-3 py-2">
          <p className="font-medium text-destructive">Por que está fora do ar</p>
          <p className="wrap-anywhere text-muted-foreground">{reason}</p>
        </div>
      )}
      <ul className="grid list-disc gap-1.5 pl-5">
        <li>
          Sai das suas publicações em: <strong>{namesOf(removed)}</strong>.
        </li>
        {kept.length === 0 ? null : (
          <li>
            Continua como está em: <strong>{namesOf(kept)}</strong>.
          </li>
        )}
        <li>Os pedidos que já chegaram continuam em Pedidos.</li>
        <li>Não dá para desfazer, mas você pode publicar o produto de novo pelo Catálogo.</li>
      </ul>
    </div>
  );
}

function RemovalActions({ listing, onDone }: { listing: RemovedListing; onDone: () => void }) {
  const mutation = useRemoveListing(onDone);
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onDone}>
        Cancelar
      </Button>
      <Button
        type="button"
        variant="destructive"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate(listing.listingId)}
      >
        {mutation.isPending ? "Removendo…" : "Remover publicação"}
      </Button>
    </DialogFooter>
  );
}

/**
 * "Remover publicação" of a listing the marketplace took down (or never took): it leaves the
 * stores where it is off, so the product can be published there again.
 */
export function RemoveListingDialog({
  open,
  onOpenChange,
  listing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listing: RemovedListing;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg">Remover publicação</DialogTitle>
          <DialogDescription className="wrap-anywhere">{listing.title}</DialogDescription>
        </DialogHeader>
        {open ? (
          <>
            <RemovalDetails listing={listing} />
            <RemovalActions listing={listing} onDone={() => onOpenChange(false)} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
