import { AddIcon, CheckIcon, TrashBinTrashIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ProductVisual } from "@/components/catalog/product-visual";
import { SearchInput } from "@/components/data/search-input";
import { TextField } from "@/components/form/form-field";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { DraftErrors, DraftItem } from "@/features/manual-sales/manual-sale-draft";
import { draftItemTotalCents } from "@/features/manual-sales/manual-sale-draft";
import { nextProductPage } from "@/features/manual-sales/manual-sale-product-pages";
import {
  searchManualSaleProductsFn,
  soldBeforeProductsFn,
} from "@/features/manual-sales/manual-sale.functions";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { maskCurrencyInput } from "@/lib/currency-mask";

const SEARCH_DELAY_MILLISECONDS = 250;
export const PRODUCT_SEARCH_ID = "manual-sale-product-search";

type ProductPage = Awaited<ReturnType<typeof searchManualSaleProductsFn>>;
export type FoundProduct = ProductPage["items"][number];

function stockLabel(stock: number): string {
  if (stock <= 0) {
    return "Sem estoque";
  }
  return stock === 1 ? "1 em estoque" : `${stock} em estoque`;
}

/** The product photo as a small square, the same in the results, the sale and the summary. */
function ProductThumb({ imageUrl, title }: { imageUrl: string | null; title: string }) {
  return (
    <ProductVisual
      imageUrl={imageUrl}
      title={title}
      categoryName={null}
      compact
      className="size-12 shrink-0 rounded-lg"
    />
  );
}

function addLabel(isChosen: boolean): string {
  return isChosen ? "Adicionado" : "Adicionar";
}

function useProductPages(query: string) {
  return useInfiniteQuery({
    queryKey: ["manual-sale-products", query],
    queryFn: ({ pageParam }) => searchManualSaleProductsFn({ data: { query, page: pageParam } }),
    initialPageParam: 1,
    getNextPageParam: (last: ProductPage) => nextProductPage(last),
  });
}

/**
 * Finds the products to add, by name or code, from every supplier the reseller can sell: a few
 * at a time, with how many match, so a big catalog never lands on screen all at once.
 */
export function ProductSearch({
  error,
  chosenIds,
  onAdd,
}: {
  error: string | undefined;
  chosenIds: ReadonlySet<string>;
  onAdd: (product: FoundProduct) => void;
}) {
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MILLISECONDS);
  const results = useProductPages(query);
  const products = results.data?.pages.flatMap((page) => page.items);
  const total = results.data?.pages[0]?.total ?? 0;
  return (
    <div className="space-y-2">
      <div id={PRODUCT_SEARCH_ID} tabIndex={-1} className="outline-none">
        <SearchInput
          label="Buscar produto"
          placeholder="Nome ou código do produto"
          maxLength={100}
          value={search}
          onValueChange={setSearch}
        />
      </div>
      {error === undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {query === "" ? <SoldBefore chosenIds={chosenIds} onAdd={onAdd} /> : null}
      {products === undefined ? (
        <ResultsSkeleton />
      ) : (
        <ProductResults
          key={query}
          products={products}
          total={total}
          searching={query !== ""}
          chosenIds={chosenIds}
          onAdd={onAdd}
          more={{
            left: results.hasNextPage ? total - products.length : 0,
            loading: results.isFetchingNextPage,
            onLoad: () => void results.fetchNextPage(),
          }}
        />
      )}
    </div>
  );
}

/**
 * The products this reseller already sold by hand, on top while nothing is typed: the next sale of
 * the same product is one tap, with no search.
 */
function SoldBefore({
  chosenIds,
  onAdd,
}: {
  chosenIds: ReadonlySet<string>;
  onAdd: (product: FoundProduct) => void;
}) {
  const soldBefore = useQuery({
    queryKey: ["manual-sale-sold-before"],
    queryFn: () => soldBeforeProductsFn(),
  });
  const products = soldBefore.data ?? [];
  if (products.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="manual-sale-sold-before" className="space-y-2">
      <h3 id="manual-sale-sold-before" className="text-sm font-medium">
        Vendidos antes
      </h3>
      <ul className="motion-list divide-y rounded-xl border border-border">
        {products.map((product) => (
          <FoundRow
            key={product.id}
            product={product}
            chosen={chosenIds.has(product.id)}
            onAdd={onAdd}
          />
        ))}
      </ul>
    </section>
  );
}

const SKELETON_ROWS = ["a", "b", "c"];

/** The results in their own shape while they load: photo, two lines and the button. */
function ResultsSkeleton() {
  return (
    <output
      aria-label="Carregando produtos"
      className="block divide-y rounded-xl border border-border"
    >
      {SKELETON_ROWS.map((key) => (
        <div key={key} className="flex items-center gap-3 px-3 py-2.5">
          <Skeleton className="size-12 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <Skeleton className="h-9 w-28 rounded-xl" />
        </div>
      ))}
    </output>
  );
}

function countLine(total: number, searching: boolean): string {
  const noun = total === 1 ? "produto" : "produtos";
  if (searching) {
    return `${total} ${noun} com essa busca`;
  }
  return `${total} ${noun} à venda. Digite o nome ou o código para achar mais rápido.`;
}

function FoundRow({
  product,
  chosen,
  onAdd,
}: {
  product: FoundProduct;
  chosen: boolean;
  onAdd: (product: FoundProduct) => void;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <ProductThumb imageUrl={product.imageUrl} title={product.title} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block text-sm font-medium break-words">{product.title}</span>
        <span className="block text-footnote break-words text-muted-foreground">
          {product.supplierName} · código {product.sku} · {stockLabel(product.stock)} · sugerido{" "}
          {formatCents(product.suggestedPriceCents)}
        </span>
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={chosen}
        onClick={() => onAdd(product)}
        aria-label={`${addLabel(chosen)} ${product.title}, código ${product.sku}`}
      >
        {chosen ? (
          <Icon icon={CheckIcon} aria-hidden="true" className="motion-icon-pop" />
        ) : (
          <Icon icon={AddIcon} aria-hidden="true" />
        )}
        {addLabel(chosen)}
      </Button>
    </li>
  );
}

function ProductResults({
  products,
  total,
  searching,
  chosenIds,
  onAdd,
  more,
}: {
  products: FoundProduct[];
  total: number;
  searching: boolean;
  chosenIds: ReadonlySet<string>;
  onAdd: (product: FoundProduct) => void;
  more: { left: number; loading: boolean; onLoad: () => void };
}) {
  if (products.length === 0) {
    return (
      <p className="rounded-xl bg-muted/50 p-4 text-sm text-muted-foreground">
        Nenhum produto com esse nome. Tente outro nome ou o código do produto.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-footnote text-muted-foreground" aria-live="polite">
        {countLine(total, searching)}
      </p>
      <ul
        aria-label="Produtos encontrados"
        className="motion-list divide-y rounded-xl border border-border"
      >
        {products.map((product) => (
          <FoundRow
            key={product.id}
            product={product}
            chosen={chosenIds.has(product.id)}
            onAdd={onAdd}
          />
        ))}
      </ul>
      {more.left <= 0 ? null : (
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={more.loading}
          onClick={more.onLoad}
        >
          {more.loading ? "Carregando…" : `Mostrar mais produtos (faltam ${more.left})`}
        </Button>
      )}
    </div>
  );
}

/** One chosen product: how many were sold and for how much, each unit. */
export function SaleItemRow({
  item,
  index,
  errors,
  onChange,
  onRemove,
}: {
  item: DraftItem;
  index: number;
  errors: DraftErrors;
  onChange: (patch: Partial<Pick<DraftItem, "quantity" | "price">>) => void;
  onRemove: () => void;
}) {
  const quantityError = errors[`items.${index}.quantity`];
  const priceError = errors[`items.${index}.unitPriceCents`];
  return (
    <li className="motion-rise space-y-3 rounded-xl border border-border p-3">
      <div className="flex items-start gap-3">
        <ProductThumb imageUrl={item.imageUrl} title={item.title} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium break-words">{item.title}</span>
          <span className="block text-footnote text-muted-foreground">
            {item.supplierName} · {stockLabel(item.stock)}
          </span>
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={onRemove}
          aria-label={`Tirar ${item.title} da venda`}
        >
          <Icon icon={TrashBinTrashIcon} aria-hidden="true" />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id={`manual-sale-items-${index}-quantity`}
          label="Quantidade"
          inputMode="numeric"
          value={item.quantity}
          errors={quantityError === undefined ? [] : [quantityError]}
          onValueChange={(quantity) => onChange({ quantity: quantity.replace(/\D/g, "") })}
        />
        <TextField
          id={`manual-sale-items-${index}-unitPriceCents`}
          label="Preço de venda (R$)"
          inputMode="numeric"
          value={item.price}
          errors={priceError === undefined ? [] : [priceError]}
          onValueChange={(price) => onChange({ price: maskCurrencyInput(price) })}
        />
      </div>
    </li>
  );
}

/** One product as the summary shows it: photo, name, how many and the line's total. */
export function SaleItemSummary({ item }: { item: DraftItem }) {
  const lineTotal = draftItemTotalCents(item);
  return (
    <li className="flex items-center gap-3 p-3">
      <ProductThumb imageUrl={item.imageUrl} title={item.title} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block text-sm font-medium break-words">{item.title}</span>
        <span className="block text-footnote text-muted-foreground">
          {item.quantity} × R$ {item.price}
        </span>
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums">
        {lineTotal === null ? "—" : formatCents(lineTotal)}
      </span>
    </li>
  );
}
