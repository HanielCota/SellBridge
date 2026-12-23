import { ToneStatus } from "@/components/data/tone-status";
import { firstErrorMessage } from "@/components/form/form-field";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { type ListingStore } from "@/features/listings/listing-form-schema";

const MARKETPLACE_NAMES: Record<ListingStore["marketplace"], string> = {
  mercado_livre: "Mercado Livre",
  shopee: "Shopee",
  tiktok_shop: "TikTok Shop",
  mock: "Loja simulada",
};

function StoreOption({
  store,
  checked,
  onCheckedChange,
}: {
  readonly store: ListingStore;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Label
      htmlFor={`store-${store.id}`}
      className={cn(
        "flex min-h-15 items-center gap-3 rounded-2xl border border-field-border bg-field px-3 py-2.5 font-normal transition-[border-color,background-color] duration-200 has-data-checked:border-brand-strong has-data-checked:bg-brand/5 dark:has-data-checked:border-brand",
        // Only the name greys out: dimming the whole card too would fade the disabled box twice.
        store.listed ? "cursor-not-allowed" : "cursor-pointer",
      )}
    >
      <MarketplaceMark marketplace={store.marketplace} className="size-9 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-medium", store.listed && "text-muted-foreground")}>
          {store.shopName}
        </span>
        {store.listed ? (
          <ToneStatus tone="success" label="Já publicado aqui" />
        ) : (
          <span className="block text-sm text-muted-foreground">
            {MARKETPLACE_NAMES[store.marketplace]}
          </span>
        )}
      </span>
      <Checkbox
        id={`store-${store.id}`}
        checked={checked}
        disabled={store.listed}
        onCheckedChange={(next) => onCheckedChange(next === true)}
      />
    </Label>
  );
}

export function StoreSelection({
  stores,
  selectedIds,
  errors,
  onChange,
}: {
  readonly stores: readonly ListingStore[];
  readonly selectedIds: readonly string[];
  readonly errors: readonly unknown[];
  readonly onChange: (storeConnectionIds: string[]) => void;
}) {
  const message = firstErrorMessage(errors);
  const open = stores.filter((store) => !store.listed);
  const allSelected = selectedIds.length === open.length;
  return (
    <fieldset>
      <legend className="float-left mb-3 text-sm font-medium">Onde publicar?</legend>
      {open.length > 1 ? (
        <button
          type="button"
          onClick={() => onChange(allSelected ? [] : open.map((store) => store.id))}
          className="float-right -my-3 min-h-11 rounded-md text-sm font-medium text-brand-text transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {allSelected ? "Limpar seleção" : "Marcar todas"}
        </button>
      ) : null}
      <div className={cn("clear-both grid gap-2", stores.length > 1 && "sm:grid-cols-2")}>
        {stores.map((store) => (
          <StoreOption
            key={store.id}
            store={store}
            checked={selectedIds.includes(store.id)}
            onCheckedChange={(on) =>
              onChange(
                on ? [...selectedIds, store.id] : selectedIds.filter((id) => id !== store.id),
              )
            }
          />
        ))}
      </div>
      {open.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Este produto já está publicado em todas as suas lojas. Para mudar preço ou texto, edite o
          anúncio em Publicações.
        </p>
      ) : null}
      <div className="mt-2 min-h-5">
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </div>
    </fieldset>
  );
}
