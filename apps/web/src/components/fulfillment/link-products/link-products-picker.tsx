import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { SearchInput } from "@/components/data/search-input";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { adProductSearch } from "@/features/fulfillment/ad-product-search";
import {
  type LinkProduct,
  MAX_LINK_BATCH_SIZE,
  MAX_LINK_SEARCH_PAGE,
  soldItemLabel,
} from "@/features/fulfillment/link-products";
import {
  adsWithoutProductQueryKey,
  linkOrderItemsFn,
  searchLinkProductsFn,
  suggestLinkProductsFn,
} from "@/features/fulfillment/listing-link.functions";
import { nextProductPage } from "@/features/manual-sales/manual-sale-product-pages";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { SalePicksPanel, SingleSummary, type SoldItemPick } from "./link-summary";
import { ModelResults } from "./model-results";

const SEARCH_DELAY_MILLISECONDS = 250;

export interface LinkableItem {
  id: string;
  title: string;
  quantity: number;
  /** The marketplace sent the ad id, so the ad's next sales arrive tied too. */
  adKnown: boolean;
}

type ProductPage = Awaited<ReturnType<typeof searchLinkProductsFn>>;

/** The suggestion fills each item until the reseller taps another product for it. */
function useSalePicks(items: readonly LinkableItem[]) {
  const [chosen, setChosen] = useState<Readonly<Record<string, LinkProduct>>>({});
  const [activeItemId, setActiveItemId] = useState<string>();
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeItemId),
  );
  const setActiveIndex = (index: number) => setActiveItemId(items[index]?.id);
  const suggestions = useQuery({
    queryKey: ["link-suggestions", items.map((item) => item.title)],
    queryFn: () => suggestLinkProductsFn({ data: { titles: items.map((item) => item.title) } }),
  });
  const picks: SoldItemPick[] = items.map((item, index) => {
    const own = chosen[item.id];
    const suggestion = suggestions.data?.[index] ?? null;
    return {
      label: soldItemLabel(item.title, index),
      quantity: item.quantity,
      product: own ?? suggestion,
      suggested: own === undefined && suggestion !== null,
    };
  });
  const pick = (product: LinkProduct) => {
    const item = items[activeIndex];
    if (item === undefined) {
      return;
    }
    setChosen((current) => ({ ...current, [item.id]: product }));
    const nextMissing = picks.findIndex(
      (entry, index) => index > activeIndex && entry.product === null,
    );
    if (nextMissing !== -1) {
      setActiveIndex(nextMissing);
    }
  };
  return { picks, activeIndex, setActiveIndex, pick };
}

function useLinkSearch(startingTitle: string) {
  const [search, setSearch] = useState(() => adProductSearch(startingTitle));
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MILLISECONDS);
  const results = useInfiniteQuery({
    queryKey: ["link-products", query],
    queryFn: ({ pageParam }) => searchLinkProductsFn({ data: { query, page: pageParam } }),
    initialPageParam: 1,
    getNextPageParam: (last: ProductPage) =>
      last.page < MAX_LINK_SEARCH_PAGE ? nextProductPage(last) : undefined,
  });
  return { search, setSearch, results };
}

/** Asks for the next page once the end of the list scrolls into view: no button to press. */
function useLoadWhenVisible(load: () => void, enabled: boolean) {
  const marker = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const element = marker.current;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        load();
      }
    });
    if (element !== null && enabled) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [load, enabled]);
  return marker;
}

function linkedToast(count: number, adKnown: boolean): string {
  if (count > 1) {
    return `${count} produtos ligados. Agora é só enviar ao fornecedor.`;
  }
  return adKnown
    ? "Produto ligado. As próximas vendas deste anúncio já chegam ligadas."
    : "Produto ligado. Agora é só enviar ao fornecedor.";
}

function useLinkSale(
  items: readonly LinkableItem[],
  picks: readonly SoldItemPick[],
  onLinked: () => Promise<void>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      linkOrderItemsFn({
        data: {
          links: items.flatMap((item, index) => {
            const product = picks[index]?.product;
            return product === null || product === undefined
              ? []
              : [{ orderItemId: item.id, productId: product.id }];
          }),
        },
      }),
    onSuccess: () => {
      toast.success(
        linkedToast(
          items.length,
          items.every((item) => item.adKnown),
        ),
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
    // Earlier links may have committed even if a later one failed.
    onSettled: async () => {
      await Promise.all([
        onLinked(),
        client.invalidateQueries({ queryKey: adsWithoutProductQueryKey }),
      ]);
    },
  });
}

/**
 * Ties the items of a sale from an ad made directly on Shopee or Mercado Livre to the catalog
 * products they are: one product per sold item, proposed by the screen and confirmed by the reseller.
 * Inline, not a dialog: the forward form may already sit in one.
 */
export function LinkProductsPicker({
  items: pendingItems,
  onLinked,
}: {
  items: readonly LinkableItem[];
  onLinked: () => Promise<void>;
}) {
  const items = pendingItems.slice(0, MAX_LINK_BATCH_SIZE);
  const sale = useSalePicks(items);
  const link = useLinkSale(items, sale.picks, onLinked);
  const several = items.length > 1;
  return (
    <section
      aria-label={several ? `Ligar os ${items.length} produtos desta venda` : "Escolher o produto"}
      className="@container grid gap-3 rounded-2xl border border-border p-3"
    >
      <PickerHeading items={items} activeLabel={sale.picks[sale.activeIndex]?.label} />
      {pendingItems.length > items.length ? (
        <p className="text-sm text-muted-foreground">
          Ligue estes {items.length} itens para continuar com os demais.
        </p>
      ) : null}
      <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_20rem]">
        {several ? (
          <div className="@2xl:order-last">
            <SalePicksPanel
              picks={sale.picks}
              activeIndex={sale.activeIndex}
              linking={link.isPending}
              onActivate={sale.setActiveIndex}
              onLink={() => link.mutate()}
            />
          </div>
        ) : null}
        <ProductSearch
          startingTitle={items[0]?.title ?? ""}
          picks={sale.picks}
          activeIndex={sale.activeIndex}
          onPick={sale.pick}
        />
      </div>
      {several || sale.picks[0] === undefined ? null : (
        <SingleSummary pick={sale.picks[0]} linking={link.isPending} onLink={() => link.mutate()} />
      )}
      <p className="text-footnote text-muted-foreground">
        Não achou o produto? Ele pode ter saído de venda.{" "}
        <Link
          to="/suporte/novo"
          className="font-medium text-foreground underline underline-offset-4"
        >
          Abrir chamado
        </Link>
      </p>
    </section>
  );
}

function PickerHeading({
  items,
  activeLabel,
}: {
  items: readonly LinkableItem[];
  activeLabel: string | undefined;
}) {
  if (items.length === 1) {
    return (
      <div className="grid gap-1">
        <p className="font-medium">Qual produto do fornecedor é este?</p>
        <p className="text-sm break-words text-muted-foreground">Vendido: {items[0]?.title}</p>
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <p className="font-medium">Ligue os {items.length} produtos desta venda</p>
      <p className="text-sm text-muted-foreground">
        Escolhendo para: <strong className="text-foreground">{activeLabel}</strong>. Confira cada
        item no resumo.
      </p>
    </div>
  );
}

function endOfListText(hasNextPage: boolean, products: LinkProduct[] | undefined): string | null {
  if (hasNextPage) {
    return "Carregando mais produtos…";
  }
  if (products === undefined || products.length === 0) {
    return null;
  }
  return "Esses são todos os produtos encontrados.";
}

function ProductSearch({
  startingTitle,
  picks,
  activeIndex,
  onPick,
}: {
  startingTitle: string;
  picks: readonly SoldItemPick[];
  activeIndex: number;
  onPick: (product: LinkProduct) => void;
}) {
  const { search, setSearch, results } = useLinkSearch(startingTitle);
  const products = results.data?.pages.flatMap((page) => page.items);
  const total = results.data?.pages[0]?.total ?? 0;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <SearchInput
        label="Buscar produto"
        placeholder="Nome ou código do produto"
        maxLength={100}
        value={search}
        onValueChange={setSearch}
      />
      {products === undefined ? null : (
        <p className="text-footnote text-muted-foreground" aria-live="polite">
          {total === 1 ? "1 produto encontrado" : `${total} produtos encontrados`}
        </p>
      )}
      <div className="max-h-[28rem] overflow-y-auto overscroll-contain rounded-xl">
        {products === undefined && results.isError ? (
          <ErrorState
            message="Não foi possível buscar os produtos."
            onRetry={() => void results.refetch()}
          />
        ) : (
          <ModelResults
            products={products}
            loading={results.isPending}
            state={{
              activeIndex,
              picks: picks.map((pick) => pick.product),
            }}
            onPick={onPick}
          />
        )}
        <ProductSearchFooter results={results} products={products} total={total} />
      </div>
    </div>
  );
}

function ProductSearchFooter({
  results,
  products,
  total,
}: {
  results: ReturnType<typeof useLinkSearch>["results"];
  products: LinkProduct[] | undefined;
  total: number;
}) {
  const loadMore = useLoadWhenVisible(
    () => void results.fetchNextPage(),
    results.hasNextPage && !results.isFetchingNextPage && !results.isFetchNextPageError,
  );
  if (results.isFetchNextPageError) {
    return (
      <Button
        type="button"
        variant="outline"
        className="m-2"
        onClick={() => void results.fetchNextPage()}
      >
        Tentar carregar mais produtos
      </Button>
    );
  }
  return (
    <ul aria-hidden="true">
      <li ref={loadMore} className="py-3 text-center text-sm text-muted-foreground">
        {products !== undefined && products.length < total && !results.hasNextPage
          ? "Use um nome mais específico ou o código para encontrar outros produtos."
          : endOfListText(results.hasNextPage, products)}
      </li>
    </ul>
  );
}
