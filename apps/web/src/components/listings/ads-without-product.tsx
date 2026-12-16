import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  adsWithoutProductFn,
  adsWithoutProductQueryKey,
} from "@/features/fulfillment/listing-link.functions";
import { cn } from "@/lib/utils";

type AdWithoutProduct = Awaited<ReturnType<typeof adsWithoutProductFn>>[number];

/** Enough to see the list matters without pushing the publications below the fold. */
const ADS_SHOWN_FIRST = 3;

const MARKETPLACE_NAMES = { shopee: "Shopee", mercado_livre: "Mercado Livre" } as const;

function waitingSalesLabel(count: number): string {
  return count === 1 ? "1 venda esperando" : `${count} vendas esperando`;
}

/**
 * Ads made straight on the marketplace whose sales wait for a supplier product. Tying the product
 * once, on the newest sale, ties the ad's other waiting sales and the ones still to come.
 */
export function AdsWithoutProduct() {
  const ads = useQuery({
    queryKey: adsWithoutProductQueryKey,
    queryFn: () => adsWithoutProductFn(),
  });
  const [showAll, setShowAll] = useState(false);
  if (ads.data === undefined || ads.data.length === 0) {
    return null;
  }
  const shown = showAll ? ads.data : ads.data.slice(0, ADS_SHOWN_FIRST);
  const hidden = ads.data.length - shown.length;
  return (
    <section
      aria-labelledby="ads-without-product-title"
      className="mb-6 grid gap-3 rounded-2xl border p-4"
    >
      <div className="grid gap-1">
        <h2 id="ads-without-product-title" className="text-base font-semibold">
          Anúncios sem produto ligado
        </h2>
        <p className="text-sm text-muted-foreground">
          As vendas destes anúncios só vão ao fornecedor depois que você escolher o produto. Ligue
          uma vez: as próximas vendas do anúncio já chegam ligadas.
        </p>
      </div>
      <ul className="grid gap-2">
        {shown.map((ad) => (
          <AdRow key={ad.newestOrderId} ad={ad} />
        ))}
      </ul>
      {hidden > 0 ? (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 justify-self-start"
          onClick={() => setShowAll(true)}
        >
          Mostrar todos os {ads.data.length} anúncios
        </Button>
      ) : null}
    </section>
  );
}

function AdRow({ ad }: { ad: AdWithoutProduct }) {
  return (
    <li className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3 sm:flex-row sm:items-center">
      <div className="grid min-w-0 gap-0.5">
        <span className="truncate font-medium">{ad.adName}</span>
        <span className="text-sm text-muted-foreground">
          {ad.storeName} · {MARKETPLACE_NAMES[ad.marketplace]} ·{" "}
          {waitingSalesLabel(ad.waitingSales)}
        </span>
      </div>
      <Link
        to="/pedidos/$orderId"
        params={{ orderId: ad.newestOrderId }}
        className={cn(buttonVariants({ variant: "secondary" }), "min-h-11 shrink-0 sm:ml-auto")}
      >
        Ligar o produto
      </Link>
    </li>
  );
}
