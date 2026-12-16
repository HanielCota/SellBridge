import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";
import { adsWithoutProductFn } from "@/features/fulfillment/listing-link.functions";
import { cn } from "@/lib/utils";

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
    queryKey: ["ads-without-product"],
    queryFn: () => adsWithoutProductFn(),
  });
  if (ads.data === undefined || ads.data.length === 0) {
    return null;
  }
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
        {ads.data.map((ad) => (
          <li
            key={ad.newestOrderId}
            className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3 sm:flex-row sm:items-center"
          >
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
              className={cn(
                buttonVariants({ variant: "secondary" }),
                "min-h-11 shrink-0 sm:ml-auto",
              )}
            >
              Ligar o produto
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
