import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_BACK_IN_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ProductPhoto } from "@/components/fulfillment/link-products/product-photo";
import { outOfStockMarkedMessage } from "@/features/supplier-panel/orders/out-of-stock";
import {
  useOutOfStockMark,
  useSupplierShipmentUpdate,
  type ZeroedProducts,
} from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";

/** One product line of the parcel, as the panel lists it. */
export interface ParcelItem {
  orderItemId: string;
  title: string;
  sku: string;
  quantity: number;
  /** The product's first photo; null when it has none. */
  imageUrl: string | null;
}

interface ParcelRef {
  supplierId: string;
  shipmentId: string;
  status: FulfillmentStatus;
}

/** The mark, its undo and "O item chegou", each telling the supplier how it went. */
function useStockMarkActions({ supplierId, shipmentId, status }: ParcelRef) {
  const update = useSupplierShipmentUpdate(supplierId);
  const outOfStock = useOutOfStockMark(supplierId);
  const [pending, setPending] = useState(false);
  const run = async <TResult,>(write: () => Promise<TResult>): Promise<TResult | null> => {
    setPending(true);
    try {
      return await write();
    } catch (error) {
      toast.error(errorMessage(error), { id: "action-error" });
      return null;
    } finally {
      setPending(false);
    }
  };
  const undo = async (zeroed: ZeroedProducts) => {
    const done = await run(async () => {
      await outOfStock.undo({ shipmentId, status, zeroed });
      return true;
    });
    if (done === true) toast.success("Desfeito: o estoque e o pedido voltaram como estavam.");
  };
  const markOut = async (orderItemIds: string[]): Promise<boolean> => {
    const zeroed = await run(() => outOfStock.mark({ shipmentId, status, orderItemIds }));
    if (zeroed === null) return false;
    const message = outOfStockMarkedMessage(zeroed);
    toast.success(message.title, {
      description: message.description,
      action: { label: "Desfazer", onClick: () => void undo(zeroed) },
    });
    return true;
  };
  const markBack = async () => {
    const note = SUPPLIER_BACK_IN_STOCK_NOTE;
    const write = { shipmentId, status, carrier: "", trackingCode: "", trackingUrl: "", note };
    const done = await run(async () => {
      await update(write);
      return true;
    });
    if (done === true) toast.success("Avisamos o revendedor que o item chegou.");
  };
  return { pending, markOut, markBack };
}

/**
 * The supplier's "Sem estoque" mark on a parcel still in its hands. Confirmed, the parcel carries
 * the mark (the reseller reads it, SellBridge holds the accept) and the chosen products drop to
 * zero, so the listings stop selling them; the toast's undo brings both back. Marked, it turns
 * into "O item chegou", which clears the mark.
 */
export function OutOfStockMark({
  marked,
  items,
  ...parcel
}: ParcelRef & {
  /** The parcel already carries the mark (its problems list "Sem estoque"). */
  marked: boolean;
  items: readonly ParcelItem[];
}) {
  const actions = useStockMarkActions(parcel);
  const [confirming, setConfirming] = useState(false);
  if (marked) {
    return (
      <MarkButton
        label="O item chegou"
        hint="Tira o aviso de sem estoque e o pedido segue para a etiqueta. Para o produto voltar a vender, atualize o estoque dele em Produtos."
        pending={actions.pending}
        onClick={actions.markBack}
      />
    );
  }
  if (confirming) {
    return (
      <OutOfStockConfirm
        items={items}
        pending={actions.pending}
        onConfirm={async (orderItemIds) => {
          if (await actions.markOut(orderItemIds)) setConfirming(false);
        }}
        onCancel={() => setConfirming(false)}
      />
    );
  }
  return (
    <MarkButton
      label="Sem estoque"
      hint="Para as vendas do produto em todas as lojas e avisa o revendedor no pedido."
      pending={actions.pending}
      onClick={async () => setConfirming(true)}
    />
  );
}

/**
 * Says what the mark does before it happens. A parcel with several products asks which ran out;
 * all start ticked, so a supplier who just confirms stops every one.
 */
function OutOfStockConfirm({
  items,
  pending,
  onConfirm,
  onCancel,
}: {
  items: readonly ParcelItem[];
  pending: boolean;
  onConfirm: (orderItemIds: string[]) => Promise<void>;
  onCancel: () => void;
}) {
  const headingId = useId();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(items.map((item) => item.orderItemId)),
  );
  const several = items.length > 1;
  const nothingChosen = several && chosen.size === 0;
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-2xl border p-4">
      <h3 id={headingId} className="text-body font-semibold">
        {several ? "Quais produtos acabaram?" : "Marcar sem estoque?"}
      </h3>
      {several ? (
        <ProductChoices items={items} chosen={chosen} onChange={setChosen} />
      ) : (
        <ProductLines items={items} />
      )}
      <p className="text-footnote text-muted-foreground">
        {several ? "O estoque dos produtos marcados" : "O estoque deste produto"} vai para zero e as
        vendas param em todas as lojas. O revendedor vê o aviso no pedido. Quando chegar, atualize o
        estoque em Produtos.
      </p>
      {nothingChosen ? (
        <p className="text-footnote text-destructive" aria-live="polite">
          Marque pelo menos um produto.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={pending || nothingChosen}
          onClick={() => void onConfirm([...chosen])}
        >
          {pending ? "Salvando…" : "Marcar sem estoque"}
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Voltar
        </Button>
      </div>
    </section>
  );
}

function ProductChoices({
  items,
  chosen,
  onChange,
}: {
  items: readonly ParcelItem[];
  chosen: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
}) {
  const toggle = (orderItemId: string, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(orderItemId);
    if (!checked) next.delete(orderItemId);
    onChange(next);
  };
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.orderItemId}>
          <label className="flex min-h-11 items-center gap-3">
            <Checkbox
              checked={chosen.has(item.orderItemId)}
              onCheckedChange={(checked) => toggle(item.orderItemId, checked === true)}
            />
            <ProductPhoto imageUrl={item.imageUrl} size="small" />
            <span>{item.title}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function ProductLines({ items }: { items: readonly ParcelItem[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.orderItemId} className="flex items-center gap-3">
          <ProductPhoto imageUrl={item.imageUrl} size="small" />
          <span>{item.title}</span>
        </li>
      ))}
    </ul>
  );
}

function MarkButton({
  label,
  hint,
  pending,
  onClick,
}: {
  label: string;
  hint: string;
  pending: boolean;
  onClick: () => Promise<void>;
}) {
  return (
    <div className="space-y-1.5">
      <Button type="button" variant="outline" disabled={pending} onClick={() => void onClick()}>
        {pending ? "Salvando…" : label}
      </Button>
      <p className="text-footnote text-muted-foreground">{hint}</p>
    </div>
  );
}
