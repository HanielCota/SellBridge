import { useEffect, useRef, useState } from "react";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** A store of the account that could start selling the supplier. */
export interface SellProductStore {
  id: string;
  shopName: string;
  marketplace: string;
  marketplaceLabel: string;
}

function StoreOption({
  store,
  checked,
  disabled,
  onChoose,
}: {
  store: SellProductStore;
  checked: boolean;
  disabled: boolean;
  onChoose: () => void;
}) {
  return (
    <label
      className={cn(
        "flex min-h-15 cursor-pointer items-center gap-3 rounded-2xl p-3 ring-1 ring-border ring-inset hover:bg-muted/60",
        "has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-ring/50",
        checked && "ring-2 ring-selected",
      )}
    >
      <input
        type="radio"
        name="sell-product-store"
        value={store.id}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className="size-5 shrink-0 accent-foreground outline-none"
      />
      <MarketplaceMark marketplace={store.marketplace} className="size-10 rounded-xl" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block font-medium break-words">{store.shopName}</span>
        <span className="block truncate text-footnote text-muted-foreground">
          {store.marketplaceLabel}
        </span>
      </span>
    </label>
  );
}

/** The keyboard starts on the store already marked: this step took the place of the product. */
function StoreOptions({
  stores,
  value,
  disabled,
  onChange,
}: {
  stores: readonly SellProductStore[];
  value: string | null;
  disabled: boolean;
  onChange: (storeId: string) => void;
}) {
  const listRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    listRef.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, []);
  return (
    <fieldset ref={listRef} className="grid min-w-0 gap-2.5">
      <legend className="sr-only">Loja</legend>
      {stores.map((store) => (
        <StoreOption
          key={store.id}
          store={store}
          checked={store.id === value}
          disabled={disabled}
          onChoose={() => onChange(store.id)}
        />
      ))}
    </fieldset>
  );
}

/**
 * The product window's second step: which store starts selling the supplier. Asked even with a
 * single store, so she always knows where the supplier goes (decision of 21/12/2026).
 */
export function SellProductStoreStep({
  stores,
  isAdding,
  error,
  onStoreChange,
  onBack,
  onConfirm,
}: {
  stores: readonly SellProductStore[];
  isAdding: boolean;
  error: Error | null;
  /** The refusal on screen was about the store marked before. */
  onStoreChange: () => void;
  onBack: () => void;
  onConfirm: (storeId: string) => void;
}) {
  const [storeId, setStoreId] = useState(stores[0]?.id ?? null);

  function chooseStore(chosenId: string) {
    setStoreId(chosenId);
    onStoreChange();
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (storeId !== null && !isAdding) {
          onConfirm(storeId);
        }
      }}
    >
      <DialogHeader className="gap-1 pr-8">
        <DialogTitle className="text-xl font-semibold tracking-tight">
          Em qual loja você quer vender?
        </DialogTitle>
        <DialogDescription>
          O fornecedor entra na loja escolhida. Os anúncios que ela já tem continuam iguais.
        </DialogDescription>
      </DialogHeader>
      <StoreOptions stores={stores} value={storeId} disabled={isAdding} onChange={chooseStore} />
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error)}
        </p>
      )}
      <DialogFooter className="sticky -bottom-5 -mx-5 -mb-5 bg-background/90 px-5 pt-3 pb-5 backdrop-blur">
        <Button type="button" variant="ghost" disabled={isAdding} onClick={onBack}>
          Voltar
        </Button>
        <Button type="submit" disabled={storeId === null || isAdding}>
          {isAdding ? "Adicionando…" : "Adicionar e ver no Catálogo"}
        </Button>
      </DialogFooter>
    </form>
  );
}
