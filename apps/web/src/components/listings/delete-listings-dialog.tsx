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
  return (
    <div className="grid gap-4 text-sm">
      <p className="rounded-xl bg-destructive/10 px-3 py-2 font-medium text-destructive">
        {leaving ?? "Ainda não estava no ar: sai só das suas publicações."}
      </p>
      <ListingsNamed listings={listings} />
      <ul className="grid list-disc gap-1.5 pl-5 text-muted-foreground">
        <li>Os pedidos que já chegaram continuam na aba de Pedidos.</li>
        <li>Publicação com venda que o comprador ainda não recebeu não é excluída.</li>
        <li>Depois de confirmar, você tem {UNDO_SECONDS} segundos para desfazer.</li>
        <li>O produto continua no Catálogo, para publicar de novo como anúncio novo.</li>
      </ul>
    </div>
  );
}

function DeletionHeader({ action, blocked }: { action: string; blocked: boolean }) {
  return (
    <DialogHeader>
      <DialogTitle className="text-lg">{action}</DialogTitle>
      <DialogDescription>
        {blocked
          ? "A exclusão automática não está disponível para esta seleção."
          : `Depois de ${UNDO_SECONDS} segundos, a exclusão é definitiva.`}
      </DialogDescription>
    </DialogHeader>
  );
}

/** Name the publications that can leave and explain which ones will stay. */
export function DeleteListingsDialog({
  open,
  onOpenChange,
  listings,
  allowPartial = false,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listings: readonly DeletedListing[];
  /** Only the selection bar can omit listings. A grouped ad must stay together. */
  allowPartial?: boolean;
  /** Runs once the deletion was accepted (to clear a selection, for one). */
  onDeleted?: () => void;
}) {
  const close = () => onOpenChange(false);
  const eligible = listings.filter((listing) => deletionRefusal(listing) === null);
  const excluded = listings.length - eligible.length;
  const blocked = eligible.length === 0 || (!allowPartial && excluded > 0);
  const mutation = useDeleteListings(eligible, () => {
    close();
    onDeleted?.();
  });
  const action = `Excluir ${plural(blocked ? listings.length : eligible.length, "publicação", "publicações")}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DeletionHeader action={action} blocked={blocked} />
        {excluded > 0 ? (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {blocked
              ? null
              : `${plural(excluded, "publicação fica de fora", "publicações ficam de fora")}. `}
            {listings.map(deletionRefusal).find((reason) => reason !== null)}
          </p>
        ) : null}
        {open && !blocked ? <Consequences listings={eligible} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={close}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="min-h-11 sm:min-h-9"
            disabled={blocked || mutation.isPending}
            onClick={() => mutation.mutate(eligible.map((listing) => listing.listingId))}
          >
            {mutation.isPending ? "Excluindo…" : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
