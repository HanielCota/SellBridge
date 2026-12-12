import { Icon } from "@/components/icons/icon";
import { formatCents, parseBrlToCents } from "@sellbridge/shared/money";
import { profitTone } from "@/components/listings/profit-split";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Button } from "@/components/ui/button";
import { estimateProfit, type SaleChannels } from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { type ListingStore, type ListingProduct } from "@/features/listings/listing-form-schema";
import { type ListingFormApi } from "@/features/listings/use-listing-form";
import { pluralize } from "@/features/listings/listing-count";

const PublishIcon = ACTION_ICONS.publish.icon;

function publishSummary(selected: readonly ListingStore[]): string {
  const [only] = selected;
  if (selected.length === 1 && only) {
    return `Vai para ${only.shopName}`;
  }
  if (selected.length === 0) {
    return "Escolha pelo menos uma loja";
  }
  return `Vai para ${pluralize(selected.length, "loja", "lojas")}`;
}

/** "Você ganha R$ 12,40 por venda": the profit stays in sight, by the button, while she scrolls. */
function BarProfit({
  priceCents,
  product,
  channels,
}: {
  readonly priceCents: number | null;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  const estimate = estimateProfit(priceCents, product, useFeeSchedule(), channels);
  if (estimate === null) {
    return <span className="block truncate text-sm font-medium">Digite o preço</span>;
  }
  if (estimate.profitCents < 0) {
    return (
      <span className="block truncate text-sm font-medium text-destructive">
        Prejuízo de {formatCents(-estimate.profitCents)} por venda
      </span>
    );
  }
  return (
    <span className="block truncate text-sm font-medium">
      Você ganha{" "}
      <span className={profitTone(estimate.profitCents, estimate.marginPercent)}>
        {formatCents(estimate.profitCents)}
      </span>{" "}
      por venda
    </span>
  );
}

function StoreMarks({ selected }: { selected: readonly ListingStore[] }) {
  return (
    <span className="hidden shrink-0 sm:flex" aria-hidden="true">
      {selected.slice(0, 3).map((store) => (
        <MarketplaceMark
          key={store.id}
          marketplace={store.marketplace}
          className="-ml-2 size-7 rounded-lg ring-2 ring-background first:ml-0"
        />
      ))}
    </span>
  );
}

interface PublishBarProps {
  readonly published: boolean;
  readonly form: ListingFormApi;
  readonly stores: readonly ListingStore[];
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  /** In a queue with products left: the button says it moves on. */
  readonly hasNext: boolean;
}

/** Sticky bar at the bottom: what she earns, where the ad goes and the one action. */
export function PublishBar({
  published,
  form,
  stores,
  product,
  channels,
  hasNext,
}: PublishBarProps) {
  return (
    <form.Subscribe
      selector={(state) => ({
        selectedIds: state.values.storeConnectionIds,
        isSubmitting: state.isSubmitting,
        price: state.values.price,
      })}
    >
      {({ selectedIds, isSubmitting, price }) => {
        const selected = stores.filter((store) => selectedIds.includes(store.id));
        return (
          <section
            aria-label="Publicar"
            className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-8 md:px-8"
          >
            <StoreMarks selected={selected} />
            <p className="min-w-0 flex-1" aria-live="polite">
              <BarProfit
                priceCents={parseBrlToCents(price)}
                product={product}
                channels={channels}
              />
              <span className="block truncate text-xs text-muted-foreground">
                {publishSummary(selected)}
              </span>
            </p>
            <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
              <Button type="submit" disabled={isSubmitting || published}>
                <Icon icon={PublishIcon} aria-hidden="true" />
                {published ? (
                  "Anúncio criado"
                ) : (
                  <PublishButtonLabel
                    isSubmitting={isSubmitting}
                    count={selected.length}
                    hasNext={hasNext}
                  />
                )}
              </Button>
            </Hint>
          </section>
        );
      }}
    </form.Subscribe>
  );
}

function PublishButtonLabel({
  isSubmitting,
  count,
  hasNext,
}: {
  isSubmitting: boolean;
  count: number;
  hasNext: boolean;
}) {
  if (isSubmitting) {
    return "Enviando…";
  }
  if (hasNext) {
    return (
      <>
        <span className="sm:hidden">Publicar e seguir</span>
        <span className="hidden sm:inline">Publicar e ir para o próximo</span>
      </>
    );
  }
  return (
    <>
      {/* On a phone the short label leaves room for the profit beside it. */}
      <span className="sm:hidden">Publicar</span>
      <span className="hidden sm:inline">{publishLabel(count)}</span>
    </>
  );
}

function publishLabel(count: number): string {
  return count === 0 ? "Publicar" : `Publicar em ${pluralize(count, "loja", "lojas")}`;
}
