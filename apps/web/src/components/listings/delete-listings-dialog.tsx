import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { LISTING_REMOVAL_UNDO_WINDOW_IN_MS } from "@sellbridge/shared/schemas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { deletionRefusal, leavingSentence } from "@/features/listings/listing-deletion";
import { useDeleteListings } from "@/features/listings/use-listing-actions";

type DeletedListing = Pick<ListingOverviewRow, "listingId" | "title" | "stores">;

/** How many publications the dialog names before summing up the rest. */
const NAMED_LISTINGS = 5;
const UNDO_SECONDS = LISTING_REMOVAL_UNDO_WINDOW_IN_MS / 1000;

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function storeNames(listing: DeletedListing): string {
  return listing.stores.map((store) => store.storeName).join(", ");
}

function ListingsNamed({ listings }: { listings: readonly DeletedListing[] }) {
  const named = listings.slice(0, NAMED_LISTINGS);
  const rest = listings.length - named.length;
  return (
    <ul className="grid gap-2 text-sm" aria-label="Publicações que serão excluídas">
      {named.map((listing) => (
        <li key={listing.listingId} className="min-w-0">
          <p className="truncate font-medium">{listing.title}</p>
          <p className="truncate text-muted-foreground">{storeNames(listing)}</p>
        </li>
      ))}
      {rest > 0 ? (
        <li className="text-muted-foreground">
          e mais {plural(rest, "publicação", "publicações")}
        </li>
      ) : null}
    </ul>
  );
}

function Consequences({ listings }: { listings: readonly DeletedListing[] }) {
  const leaving = leavingSentence(listings);
  const refusal = listings.map(deletionRefusal).find((reason) => reason !== null);
  if (refusal)
    return (
      <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
        {refusal}
      </p>
    );
  return (
    <div className="grid gap-4 text-sm">
      <p className="rounded-xl bg-destructive/10 px-3 py-2 font-medium text-destructive">
        {leaving ?? "Ainda não estava no ar: sai só das suas publicações."}
      </p>
      <ListingsNamed listings={listings} />
      <ul className="grid list-disc gap-1.5 pl-5 text-muted-foreground">
        <li>Os pedidos que já chegaram continuam em Pedidos.</li>
        <li>Publicação com venda que o comprador ainda não recebeu não é excluída.</li>
        <li>Depois de confirmar, você tem {UNDO_SECONDS} segundos para desfazer.</li>
        <li>O produto continua no Catálogo, para publicar de novo como anúncio novo.</li>
      </ul>
    </div>
  );
}

/**
 * "Excluir" for one publication or a selection: names what leaves and where, says it does not
 * come back, and confirms with the action's own name.
 */
export function DeleteListingsDialog({
  open,
  onOpenChange,
  listings,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listings: readonly DeletedListing[];
  /** Runs once the deletion was accepted (to clear a selection, for one). */
  onDeleted?: () => void;
}) {
  const close = () => onOpenChange(false);
  const mutation = useDeleteListings(listings, () => {
    close();
    onDeleted?.();
  });
  const blocked = listings.some((listing) => deletionRefusal(listing) !== null);
  const action = `Excluir ${plural(listings.length, "publicação", "publicações")}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg">{action}</DialogTitle>
          <DialogDescription>
            {blocked ? (
              listings.length === 1 ? (
                "Esta publicação precisa ser excluída diretamente na loja."
              ) : (
                "Retire da seleção as publicações que não permitem exclusão automática."
              )
            ) : (
              <>
                O anúncio é apagado da loja. Isso não dá para desfazer depois dos {UNDO_SECONDS}{" "}
                segundos.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {open ? <Consequences listings={listings} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={close}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="min-h-11 sm:min-h-9"
            disabled={blocked || mutation.isPending || listings.length === 0}
            onClick={() => mutation.mutate(listings.map((listing) => listing.listingId))}
          >
            {mutation.isPending ? "Excluindo…" : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
