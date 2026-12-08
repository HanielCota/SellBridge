import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { LISTING_TITLE_MAX_LENGTH, listingTitleSchema } from "@sellbridge/shared/schemas";
import { useState, type FormEvent } from "react";
import { TextField } from "@/components/form/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRetitleListing } from "@/features/listings/use-listing-actions";

type RetitledListing = Pick<ListingOverviewRow, "listingId" | "title" | "stores" | "family">;

/** A grouped listing goes out under its group name, so that is the title to correct. */
function publishedTitle(listing: RetitledListing): string {
  return listing.family?.name ?? listing.title;
}

/** The marketplace's own words for the refusal, so the reseller writes the title against them. */
function refusalReason(listing: RetitledListing): string | null {
  return listing.stores.find((store) => store.status === "error")?.errorReason ?? null;
}

function titleProblem(title: string): string | null {
  const parsed = listingTitleSchema.safeParse(title);
  if (parsed.success) {
    return null;
  }
  return parsed.error.issues[0]?.message ?? "Confira o título.";
}

function EditTitleForm({ listing, onDone }: { listing: RetitledListing; onDone: () => void }) {
  const [title, setTitle] = useState(publishedTitle(listing));
  const [touched, setTouched] = useState(false);
  const mutation = useRetitleListing(onDone);
  const problem = titleProblem(title);
  const unchanged = title.trim() === publishedTitle(listing).trim();
  const reason = refusalReason(listing);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (problem !== null || mutation.isPending) {
      return;
    }
    mutation.mutate({ listingId: listing.listingId, title: title.trim() });
  }

  return (
    <form className="grid gap-5" onSubmit={handleSubmit} noValidate>
      {reason === null ? null : (
        <div className="rounded-xl bg-destructive/10 px-3 py-2 text-sm">
          <p className="font-medium text-destructive">Por que não publicou</p>
          <p className="wrap-anywhere text-muted-foreground">{reason}</p>
        </div>
      )}
      <div className="grid gap-2">
        <TextField
          id="listing-title"
          label="Novo título"
          maxLength={LISTING_TITLE_MAX_LENGTH}
          value={title}
          errors={touched && problem !== null ? [problem] : []}
          onValueChange={(value) => {
            setTitle(value);
            setTouched(true);
          }}
        />
        <p className="flex justify-between gap-3 text-xs text-muted-foreground">
          <span>Diga o que é o produto. Exemplo: Bolsa feminina baguete pequena de ombro</span>
          <span className="shrink-0 tabular-nums">
            {title.length}/{LISTING_TITLE_MAX_LENGTH}
          </span>
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" disabled={mutation.isPending || unchanged}>
          {mutation.isPending ? "Publicando…" : "Salvar e tentar de novo"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A refused listing gets a new title and goes back to the marketplaces with it. */
export function EditTitleDialog({
  open,
  onOpenChange,
  listing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listing: RetitledListing;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg">Corrigir título</DialogTitle>
          <DialogDescription>
            {listing.family === null
              ? "O novo título vale só para este anúncio. Depois de salvar, publicamos de novo."
              : "O novo título vale para o anúncio com todas as cores e tamanhos. Depois de salvar, publicamos de novo."}
          </DialogDescription>
        </DialogHeader>
        {open ? <EditTitleForm listing={listing} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
