import { LayersIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { SearchInput } from "@/components/data/search-input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adProductSearch } from "@/features/fulfillment/ad-product-search";
import { linkOrderItemFn } from "@/features/fulfillment/listing-link.functions";
import { nextProductPage } from "@/features/manual-sales/manual-sale-product-pages";
import { searchManualSaleProductsFn } from "@/features/manual-sales/manual-sale.functions";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";

const SEARCH_DELAY_MILLISECONDS = 250;

type ProductPage = Awaited<ReturnType<typeof searchManualSaleProductsFn>>;
export type FoundProduct = ProductPage["items"][number];

export interface LinkableItem {
  id: string;
  title: string;
  quantity: number;
  /** The marketplace sent the ad id, so the ad's next sales of this size arrive tied too. */
  adKnown: boolean;
}

function ProductPhoto({ imageUrl }: { imageUrl: string | null }) {
  if (imageUrl === null) {
    return (
      <div
        aria-hidden="true"
        className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted"
      >
        <Icon icon={LayersIcon} className="size-5 text-muted-foreground" />
      </div>
    );
  }
  return (
    <img
      src={imageUrl}
      alt=""
      width={48}
      height={48}
      loading="lazy"
      className="size-12 shrink-0 rounded-lg object-cover"
    />
  );
}

function stockLabel(stock: number): string {
  if (stock <= 0) {
    return "sem estoque";
  }
  return stock === 1 ? "1 em estoque" : `${stock} em estoque`;
}

function linkedToast(result: { linkedItems: number; remembered: boolean }): string {
  const others = result.linkedItems - 1;
  if (others === 1) {
    return "Produto ligado. Outra venda parada deste anúncio também foi ligada.";
  }
  if (others > 1) {
    return `Produto ligado. Outras ${others} vendas paradas deste anúncio também foram ligadas.`;
  }
  return "Produto ligado. Agora é só enviar ao fornecedor.";
}

/**
 * Ties an item sold from an ad made directly on Shopee or Mercado Livre to the catalog product it is, so the
 * order can go to the supplier. Inline, not a dialog: the form may already sit in one.
 */
export function ItemProductLink({
  item,
  onLinked,
}: {
  item: LinkableItem;
  onLinked: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<FoundProduct | null>(null);
  if (!open) {
    return (
      <Button
        type="button"
        className="w-full sm:w-auto sm:justify-self-start"
        onClick={() => setOpen(true)}
      >
        Escolher o produto
      </Button>
    );
  }
  return (
    <section
      aria-label={`Escolher o produto de ${item.title}`}
      className="grid gap-3 rounded-2xl border border-border p-3"
    >
      {chosen === null ? (
        <ProductPicker adTitle={item.title} onChoose={setChosen} onCancel={() => setOpen(false)} />
      ) : (
        <LinkConfirmation
          item={item}
          product={chosen}
          onBack={() => setChosen(null)}
          onLinked={onLinked}
        />
      )}
    </section>
  );
}

function ProductPicker({
  adTitle,
  onChoose,
  onCancel,
}: {
  adTitle: string;
  onChoose: (product: FoundProduct) => void;
  onCancel: () => void;
}) {
  const [search, setSearch] = useState(() => adProductSearch(adTitle));
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MILLISECONDS);
  const results = useInfiniteQuery({
    queryKey: ["manual-sale-products", query],
    queryFn: ({ pageParam }) => searchManualSaleProductsFn({ data: { query, page: pageParam } }),
    initialPageParam: 1,
    getNextPageParam: (last: ProductPage) => nextProductPage(last),
  });
  const products = results.data?.pages.flatMap((page) => page.items);
  const total = results.data?.pages[0]?.total ?? 0;
  return (
    <>
      <div className="grid gap-1">
        <p className="font-medium">Qual produto do catálogo é este?</p>
        <p className="text-sm text-muted-foreground">
          Confira a foto, a cor e o tamanho. A busca já começa com o nome do anúncio.
        </p>
      </div>
      <SearchInput
        label="Buscar produto"
        placeholder="Nome ou código do produto"
        maxLength={100}
        value={search}
        onValueChange={setSearch}
      />
      <PickerResults
        products={products}
        loading={results.isPending}
        onChoose={onChoose}
        more={{
          left: results.hasNextPage && products !== undefined ? total - products.length : 0,
          loading: results.isFetchingNextPage,
          onLoad: () => void results.fetchNextPage(),
        }}
      />
      <Button type="button" variant="ghost" className="justify-self-start" onClick={onCancel}>
        Cancelar
      </Button>
    </>
  );
}

export function PickerResults({
  products,
  loading,
  onChoose,
  more,
}: {
  products: FoundProduct[] | undefined;
  loading: boolean;
  onChoose: (product: FoundProduct) => void;
  more: MoreProducts;
}) {
  if (loading || products === undefined) {
    return <Skeleton className="h-28 w-full rounded-xl" />;
  }
  if (products.length === 0) {
    return (
      <p className="rounded-xl bg-muted/50 p-4 text-sm text-muted-foreground">
        Nenhum produto com esse nome. Tente menos palavras ou o código do produto.
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <ul aria-label="Produtos encontrados" className="divide-y rounded-xl border border-border">
        {products.map((product) => (
          <li key={product.id} className="flex items-center gap-3 px-3 py-2.5">
            <ProductPhoto imageUrl={product.imageUrl} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 block text-sm font-medium break-words">
                {product.title}
              </span>
              <span className="block text-footnote break-words text-muted-foreground">
                {product.supplierName} · código {product.sku} · {stockLabel(product.stock)} · você
                paga {formatCents(product.costCents)}
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChoose(product)}
              aria-label={`Escolher ${product.title}, código ${product.sku}`}
            >
              Escolher
            </Button>
          </li>
        ))}
      </ul>
      <MoreProductsButton more={more} />
    </div>
  );
}

type MoreProducts = { left: number; loading: boolean; onLoad: () => void };

function MoreProductsButton({ more }: { more: MoreProducts }) {
  if (more.left <= 0) {
    return null;
  }
  return (
    <Button
      type="button"
      variant="secondary"
      className="w-full"
      disabled={more.loading}
      onClick={more.onLoad}
    >
      {more.loading ? "Carregando…" : `Ver mais produtos (faltam ${more.left})`}
    </Button>
  );
}

function LinkConfirmation({
  item,
  product,
  onBack,
  onLinked,
}: {
  item: LinkableItem;
  product: FoundProduct;
  onBack: () => void;
  onLinked: () => Promise<void>;
}) {
  const link = useMutation({
    mutationFn: () => linkOrderItemFn({ data: { orderItemId: item.id, productId: product.id } }),
    onSuccess: async (result) => {
      toast.success(linkedToast(result));
      await onLinked();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const totalCents = product.costCents * item.quantity;
  return (
    <>
      <div className="flex items-center gap-3">
        <ProductPhoto imageUrl={product.imageUrl} />
        <div className="min-w-0">
          <p className="line-clamp-2 font-medium break-words">{product.title}</p>
          <p className="text-sm text-muted-foreground">
            {product.supplierName} · código {product.sku}
          </p>
        </div>
      </div>
      <ul className="grid list-disc gap-1 pl-5 text-sm">
        <li>
          O pedido vai para {product.supplierName}, e você paga {formatCents(product.costCents)} por
          unidade
          {item.quantity > 1 ? ` (${item.quantity} unidades: ${formatCents(totalCents)})` : ""}.
        </li>
        {item.adKnown ? (
          <li>
            As próximas vendas deste anúncio, no mesmo tamanho e cor, já chegam ligadas a este
            produto.
          </li>
        ) : null}
        <li>Depois de enviar ao fornecedor, só a equipe consegue trocar o produto.</li>
      </ul>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" disabled={link.isPending} onClick={() => link.mutate()}>
          {link.isPending ? "Ligando…" : "Ligar a este produto"}
        </Button>
        <Button type="button" variant="outline" disabled={link.isPending} onClick={onBack}>
          Escolher outro
        </Button>
      </div>
    </>
  );
}
