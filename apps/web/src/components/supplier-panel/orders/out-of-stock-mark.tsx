import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_BACK_IN_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProductPhoto } from "@/components/fulfillment/link-products/product-photo";
import {
  outOfStockMarkedMessage,
  parseUnitsLeft,
} from "@/features/supplier-panel/orders/out-of-stock";
import {
  useOutOfStockMark,
  useSupplierShipmentUpdate,
  type StockMarkChanges,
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
  /** Its stock follows the supplier's Bling, so the count is Bling's, not typed here. */
  followsErp: boolean;
}

/** Long enough to notice a slip and take it back (Guilherme, 21/12/2026). */
const UNDO_WINDOW_IN_MS = 30_000;

/** One chosen item and the units left on the shelf, as the mark sends it. */
interface ItemUnitsLeft {
  orderItemId: string;
  unitsLeft: number;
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
  const undo = async (changes: StockMarkChanges) => {
    const done = await run(async () => {
      await outOfStock.undo({ shipmentId, status, changes });
      return true;
    });
    if (done === true) toast.success("Desfeito: o estoque e o pedido voltaram como estavam.");
  };
  const markOut = async (items: ItemUnitsLeft[]): Promise<boolean> => {
    const changes = await run(() => outOfStock.mark({ shipmentId, status, items }));
    if (changes === null) return false;
    const message = outOfStockMarkedMessage(changes);
    toast.success(message.title, {
      description: message.description,
      duration: UNDO_WINDOW_IN_MS,
      action: { label: "Desfazer", onClick: () => void undo(changes) },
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
 * the mark (the reseller reads it, SellBridge holds the accept) and each chosen product takes the
 * count left on the shelf, so at zero the listings stop selling it; the toast's undo, open for
 * 30 seconds, brings both back. Marked, it turns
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
        onConfirm={async (chosenItems) => {
          if (await actions.markOut(chosenItems)) setConfirming(false);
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

/** Which items ran out (all start chosen) and the units the supplier typed for each. */
function useConfirmChoices(items: readonly ParcelItem[]) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(items.map((item) => item.orderItemId)),
  );
  const [counts, setCounts] = useState<Readonly<Record<string, string>>>({});
  const countOf = (orderItemId: string) => counts[orderItemId] ?? "0";
  const typed = items.filter((item) => chosen.has(item.orderItemId) && !item.followsErp);
  const invalid = new Set(
    typed
      .filter((item) => parseUnitsLeft(countOf(item.orderItemId)) === null)
      .map((item) => item.orderItemId),
  );
  const toggle = (orderItemId: string, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(orderItemId);
    if (!checked) next.delete(orderItemId);
    setChosen(next);
  };
  const setCount = (orderItemId: string, text: string) =>
    setCounts({ ...counts, [orderItemId]: text });
  const payload = (): ItemUnitsLeft[] =>
    items
      .filter((item) => chosen.has(item.orderItemId))
      .map((item) => ({
        orderItemId: item.orderItemId,
        unitsLeft: item.followsErp ? 0 : (parseUnitsLeft(countOf(item.orderItemId)) ?? 0),
      }));
  return { chosen, invalid, countOf, toggle, setCount, payload };
}

/**
 * Says what the mark does before it happens and asks how many units are still on the shelf
 * (0 to start); a product that follows Bling is not asked, since Bling owns its count.
 */
function OutOfStockConfirm({
  items,
  pending,
  onConfirm,
  onCancel,
}: {
  items: readonly ParcelItem[];
  pending: boolean;
  onConfirm: (chosenItems: ItemUnitsLeft[]) => Promise<void>;
  onCancel: () => void;
}) {
  const headingId = useId();
  const choices = useConfirmChoices(items);
  const several = items.length > 1;
  const nothingChosen = choices.chosen.size === 0;
  const asksCount = items.some((item) => !item.followsErp);
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-2xl border p-4">
      <h3 id={headingId} className="text-body font-semibold">
        {several ? "Quais produtos acabaram?" : "Marcar sem estoque?"}
      </h3>
      <ul className="space-y-3">
        {items.map((item) => (
          <ProductRow key={item.orderItemId} item={item} several={several} choices={choices} />
        ))}
      </ul>
      <p className="text-footnote text-muted-foreground">
        {asksCount ? "Com 0, as vendas param em todas as lojas. " : null}O revendedor vê o aviso no
        pedido.
      </p>
      {nothingChosen ? (
        <p className="text-footnote text-destructive" aria-live="polite">
          Marque pelo menos um produto.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={pending || nothingChosen || choices.invalid.size > 0}
          onClick={() => void onConfirm(choices.payload())}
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

function ProductRow({
  item,
  several,
  choices,
}: {
  item: ParcelItem;
  several: boolean;
  choices: ReturnType<typeof useConfirmChoices>;
}) {
  const fieldId = useId();
  const errorId = useId();
  const chosen = choices.chosen.has(item.orderItemId);
  const wrong = choices.invalid.has(item.orderItemId);
  const product = (
    <>
      <ProductPhoto imageUrl={item.imageUrl} size="small" />
      <span>{item.title}</span>
    </>
  );
  return (
    <li className="space-y-2">
      {several ? (
        <label className="flex min-h-11 items-center gap-3">
          <Checkbox
            checked={chosen}
            onCheckedChange={(checked) => choices.toggle(item.orderItemId, checked === true)}
          />
          {product}
        </label>
      ) : (
        <div className="flex items-center gap-3">{product}</div>
      )}
      {chosen && item.followsErp ? (
        <p className="text-footnote text-muted-foreground">
          O estoque deste produto vem do Bling: as vendas param agora.
        </p>
      ) : null}
      {chosen && !item.followsErp ? (
        <div className="space-y-1">
          <Label htmlFor={fieldId}>Quantas unidades você tem agora?</Label>
          <Input
            id={fieldId}
            inputMode="numeric"
            className="w-32"
            value={choices.countOf(item.orderItemId)}
            aria-invalid={wrong}
            aria-describedby={wrong ? errorId : undefined}
            onChange={(event) => choices.setCount(item.orderItemId, event.target.value)}
          />
          {wrong ? (
            <p id={errorId} className="text-footnote text-destructive" aria-live="polite">
              Digite só números, por exemplo 0 ou 3.
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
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
