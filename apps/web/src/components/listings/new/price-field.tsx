import { formatCents, formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { firstErrorMessage } from "@/components/form/form-field";
import { Label } from "@/components/ui/label";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import { missingWeightNote, type RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type PriceChoice, readyPrices } from "@/features/listings/opening-price";
import { earningsNote, lossWarning, priceNote } from "@/features/listings/price-guidance";
import { estimateProfit, type SaleChannels } from "@/features/listings/profit";
import { type ListingFormApi } from "@/features/listings/use-listing-form";
import { useFollowChoice, usePriceCheck } from "@/features/listings/use-listing-price";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";

interface Pricing {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly ratesSource: RatesSource | null;
}

export function ListingPriceField({
  form,
  ...pricing
}: Pricing & { readonly form: ListingFormApi }) {
  return (
    <form.Subscribe selector={(state) => state.values.priceChoice}>
      {(priceChoice) => (
        <form.Field name="price">
          {(field) => (
            <PriceField
              {...pricing}
              value={field.state.value}
              choice={priceChoice}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              onChoiceChange={(next) => form.setFieldValue("priceChoice", next)}
            />
          )}
        </form.Field>
      )}
    </form.Subscribe>
  );
}

/**
 * The one price control: it opens on the price that leaves 30% (decision of 04/12/2026), open to
 * typing, with the supplier's price as information and only what she earns: the sum behind it is
 * not explained (decision of 22/12/2026).
 */
function PriceField({
  product,
  channels,
  ratesSource,
  value,
  choice,
  errors,
  onBlur,
  onChange,
  onChoiceChange,
}: Pricing & {
  readonly value: string;
  readonly choice: PriceChoice;
  readonly errors: readonly unknown[];
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const schedule = useFeeSchedule();
  const options = readyPrices(product, schedule, channels);
  useFollowChoice({ options, choice, value, onChange, onChoiceChange });
  const priceCents = parseBrlToCents(value);
  const recommended = options.find((option) => option.choice === "margin")?.priceCents ?? null;
  const estimate = estimateProfit(priceCents, product, schedule, channels);
  const priceProblem = usePriceProblem(priceCents, product, channels);
  const problem = firstErrorMessage(errors) ?? priceProblem;
  const isApproximate = ratesSource === null || missingWeightNote(product.weightGrams) !== null;
  return (
    <div className="grid gap-4">
      <div>
        <PriceInput
          value={value}
          invalid={problem !== null}
          onBlur={onBlur}
          onChange={(next) => {
            onChoiceChange("custom");
            onChange(next);
          }}
          onTidy={onChange}
        />
        <PriceGuidance
          priceCents={priceCents}
          recommendedCents={recommended}
          suggestedCents={product.suggestedPriceCents}
          onBack={() => onChoiceChange("margin")}
        />
      </div>
      <PriceProblem problem={problem} isEmpty={estimate === null} />
      {estimate === null || estimate.profitCents < 0 ? null : (
        <p className="rounded-xl bg-brand/10 px-4 py-3 text-lg font-bold text-brand-text">
          {earningsNote(estimate.profitCents, isApproximate)}
        </p>
      )}
    </div>
  );
}

/** Why the price cannot go out: at a loss, the lowest one that pays; else the server's reason. */
function usePriceProblem(
  priceCents: number | null,
  product: ListingProduct,
  channels: SaleChannels,
): string | null {
  const schedule = useFeeSchedule();
  const { floorProblem } = usePriceCheck(priceCents, product, channels);
  const estimate = estimateProfit(priceCents, product, schedule, channels);
  const losesMoney = estimate !== null && estimate.profitCents < 0;
  return (losesMoney ? lossWarning(product, schedule, channels) : null) ?? floorProblem;
}

function PriceInput({
  value,
  invalid,
  onBlur,
  onChange,
  onTidy,
}: {
  readonly value: string;
  readonly invalid: boolean;
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  /** Writes the same price as "49,90" once she leaves the field. */
  readonly onTidy: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="price">Por quanto você quer vender?</Label>
      <div className="relative">
        <span
          className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        >
          R$
        </span>
        <input
          id="price"
          inputMode="decimal"
          autoComplete="off"
          // "1.000.000,00" plus room for a typo the field can still show and explain.
          maxLength={16}
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, ""))}
          onBlur={() => {
            const cents = parseBrlToCents(value);
            if (cents !== null && cents > 0) {
              onTidy(formatCentsForInput(cents));
            }
            onBlur();
          }}
          aria-invalid={invalid ? true : undefined}
          aria-describedby="price-note price-problem"
          className="h-14 w-full rounded-xl border border-field-border bg-field pr-4 pl-12 text-2xl font-semibold tabular-nums transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        />
      </div>
    </div>
  );
}

/** The supplier's price as information, and the way back once she leaves the recommended one. */
function PriceGuidance({
  priceCents,
  recommendedCents,
  suggestedCents,
  onBack,
}: {
  readonly priceCents: number | null;
  readonly recommendedCents: number | null;
  readonly suggestedCents: number;
  readonly onBack: () => void;
}) {
  return (
    <>
      <p id="price-note" className="mt-2 text-sm text-muted-foreground">
        {priceNote({ priceCents, recommendedCents, suggestedCents })}
      </p>
      {recommendedCents === null || priceCents === recommendedCents ? null : (
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 rounded-md text-left text-sm font-medium underline underline-offset-4 outline-none hover:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Voltar para {formatCents(recommendedCents)}, o recomendado
        </button>
      )}
    </>
  );
}

/** What is wrong with the price and the lowest one that pays, or that a price is missing. */
function PriceProblem({
  problem,
  isEmpty,
}: {
  readonly problem: string | null;
  readonly isEmpty: boolean;
}) {
  return (
    <div id="price-problem" aria-live="polite" className="text-sm empty:hidden">
      {problem === null ? null : (
        <p className="rounded-xl bg-destructive/10 px-4 py-3 font-medium text-destructive">
          {problem}
        </p>
      )}
      {problem === null && isEmpty ? <p>Digite o preço para ver quanto você ganha.</p> : null}
    </div>
  );
}
