import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { type ListingStore } from "@/features/listings/listing-form-schema";
import { publishedMessage } from "@/features/listings/published-message";
import { showFromTop } from "@/features/listings/use-publish-steps";

const TITLE_ID = "published-title";

/** The end of the publish screen: what happens now, and the two places to go from here. */
export function PublishedScreen({
  stores,
  coverSrc,
  waitsForAi,
}: {
  readonly stores: readonly Pick<ListingStore, "shopName">[];
  /** The AI cover that went with the listing; null while the AI still makes it. */
  readonly coverSrc: string | null;
  readonly waitsForAi: boolean;
}) {
  useEffect(() => showFromTop(TITLE_ID), []);

  return (
    <section aria-labelledby={TITLE_ID} className="mx-auto grid max-w-100 gap-4 py-4">
      {coverSrc === null ? null : (
        <img
          src={coverSrc}
          alt="Capa do anúncio"
          width={400}
          height={400}
          className="aspect-square w-full rounded-2xl bg-muted object-contain ring-1 ring-border"
        />
      )}
      <div className="space-y-1">
        <h1 id={TITLE_ID} tabIndex={-1} className="page-title outline-none">
          Pronto!
        </h1>
        <p className="text-muted-foreground">
          {publishedMessage(
            stores.map((store) => store.shopName),
            waitsForAi,
          )}
        </p>
      </div>
      <Button asChild size="lg">
        <Link to="/catalogo">Publicar outro produto</Link>
      </Button>
      <Button asChild size="lg" variant="outline">
        <Link to="/publicacoes">Ver minhas publicações</Link>
      </Button>
    </section>
  );
}
