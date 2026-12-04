import type { ConversationOrder } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { SearchInput } from "@/components/data/search-input";
import { MoreOrdersButton } from "@/components/support/order-link-picker";
import { Skeleton } from "@/components/ui/skeleton";
import { myConversationOrdersQueryOptions } from "@/features/supplier-support/supplier-support.queries";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { orderOptionLabel } from "./order-option-label";

const SEARCH_DELAY_MILLISECONDS = 250;
const RADIO_NAME = "conversation-order";

const ROW_CLASS =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted has-checked:bg-selected has-checked:text-selected-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

function OrderRow({
  checked,
  onSelect,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <li>
      <label className={ROW_CLASS}>
        <input
          type="radio"
          name={RADIO_NAME}
          className="size-4 shrink-0 accent-current"
          checked={checked}
          onChange={onSelect}
        />
        <span className="grid min-w-0 gap-0.5">{children}</span>
      </label>
    </li>
  );
}

function OrderDetails({ order }: { order: ConversationOrder }) {
  return (
    <>
      <span className="font-medium">{orderOptionLabel(order)}</span>
      <span className="truncate opacity-80">
        {order.buyerName ?? "Comprador"} · {formatCents(order.totalCents)}
      </span>
    </>
  );
}

/** The picked order stays on the list even when the search or the page no longer brings it. */
function withPinned(
  orders: readonly ConversationOrder[],
  pinned: ConversationOrder | null,
): readonly ConversationOrder[] {
  if (pinned === null) {
    return orders;
  }
  if (orders.some((order) => order.orderId === pinned.orderId)) {
    return orders;
  }
  return [pinned, ...orders];
}

function emptyMessage(query: string): string {
  if (query === "") {
    return "Esta loja ainda não tem pedidos.";
  }
  return "Nenhum pedido com esse número ou comprador. Confira o número ou busque pelo nome.";
}

function OrderListNotes({ error, note }: { error: Error | null; note: string | null }) {
  if (error !== null) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(error)}
      </p>
    );
  }
  if (note === null) {
    return null;
  }
  return <output className="block text-sm text-muted-foreground">{note}</output>;
}

function OrderOptions({
  storeConnectionId,
  query,
  value,
  pinned,
  onSelect,
}: {
  storeConnectionId: string;
  query: string;
  value: string | undefined;
  pinned: ConversationOrder | null;
  onSelect: (order: ConversationOrder | null) => void;
}) {
  const result = useInfiniteQuery(myConversationOrdersQueryOptions(storeConnectionId, query));
  if (result.isPending) {
    return (
      <output className="grid gap-1" aria-label="Carregando pedidos">
        <Skeleton className="h-11 rounded-lg" />
        <Skeleton className="h-11 rounded-lg" />
      </output>
    );
  }
  const pages = result.data?.pages ?? [];
  const found = pages.flatMap((page) => page.items);
  const total = pages[0]?.total ?? 0;
  const note = result.isError || found.length > 0 ? null : emptyMessage(query);
  return (
    <div className="grid gap-2">
      <ul
        aria-label="Pedidos da loja"
        className="grid max-h-96 gap-0.5 overflow-y-auto rounded-xl border p-1"
      >
        <OrderRow checked={value === undefined} onSelect={() => onSelect(null)}>
          <span className="font-medium">Nenhum pedido</span>
        </OrderRow>
        {withPinned(found, pinned).map((order) => (
          <OrderRow
            key={order.orderId}
            checked={value === order.orderId}
            onSelect={() => onSelect(order)}
          >
            <OrderDetails order={order} />
          </OrderRow>
        ))}
      </ul>
      <OrderListNotes error={result.isError ? result.error : null} note={note} />
      <MoreOrdersButton
        left={result.hasNextPage ? total - found.length : 0}
        loading={result.isFetchingNextPage}
        onLoad={() => void result.fetchNextPage()}
      />
    </div>
  );
}

/**
 * The order the conversation is about, searchable by order number or buyer across all the
 * store's orders. Optional: a question about a product has none. Suggested on order topics,
 * where the supplier looks the case up.
 */
export function OrderPicker({
  storeConnectionId,
  value,
  suggested,
  prefilled,
  reader = "o fornecedor",
  onChange,
}: {
  storeConnectionId: string;
  value: string | undefined;
  suggested: boolean;
  /** Who finds the case by the order: "o fornecedor", or "o revendedor" when a supplier writes. */
  reader?: string;
  /** The order the form was opened from: listed even when older than the latest ones. */
  prefilled: ConversationOrder | null;
  onChange: (orderId: string | undefined) => void;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<ConversationOrder | null>(prefilled);
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MILLISECONDS);
  const pinned = picked !== null && picked.orderId === value ? picked : null;

  function select(order: ConversationOrder | null) {
    setPicked(order);
    onChange(order === null ? undefined : order.orderId);
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 text-sm font-medium">
        Qual pedido? {suggested ? null : "(se tiver)"}
      </legend>
      <SearchInput
        label="Buscar pedido"
        placeholder="Número do pedido ou comprador"
        maxLength={100}
        value={search}
        onValueChange={setSearch}
      />
      <OrderOptions
        storeConnectionId={storeConnectionId}
        query={query}
        value={value}
        pinned={pinned}
        onSelect={select}
      />
      {suggested ? (
        <p className="text-sm text-muted-foreground">
          Com o pedido, {reader} encontra o caso mais rápido.
        </p>
      ) : null}
    </fieldset>
  );
}
