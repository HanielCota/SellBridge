import { formatCents, formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { firstErrorMessage } from "@/components/form/form-field";
import { profitTone } from "@/components/listings/profit-split";
import { Label } from "@/components/ui/label";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import type { RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type PriceChoice, type PriceOption, readyPrices } from "@/features/listings/opening-price";
import { estimateProfit, type ProfitEstimate, type SaleChannels } from "@/features/listings/profit";
import { type ListingFormApi } from "@/features/listings/use-listing-form";
import { useFollowChoice, usePriceCheck } from "@/features/listings/use-listing-price";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { cn } from "@/lib/utils";
import { ProfitBill } from "./profit-bill";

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
 * The one price control: the price that goes out, open to typing, and the two ready ones a tap
 * away. It opens on the price that leaves 30% (decision of 04/12/2026).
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
  const { floorProblem } = usePriceCheck(priceCents, product, channels);
  const message = firstErrorMessage(errors) ?? floorProblem;
  const estimate = estimateProfit(priceCents, product, schedule, channels);
  return (
    <div className="grid gap-3">
      <PriceInput
        value={value}
        invalid={message !== null}
        onBlur={onBlur}
        onChange={(next) => {
          onChoiceChange("custom");
          onChange(next);
        }}
        onTidy={onChange}
      />
      <ReadyPrices options={options} choice={choice} onChoose={onChoiceChange} />
      <PriceResult message={message} estimate={estimate} />
      {estimate === null || priceCents === null ? null : (
        <ProfitBill
          product={product}
          estimate={estimate}
          priceCents={priceCents}
          ratesSource={ratesSource}
        />
      )}
    </div>
  );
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
          aria-describedby="price-result"
          className="h-14 w-full rounded-xl border border-field-border bg-field pr-4 pl-12 text-2xl font-semibold tabular-nums transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        />
      </div>
    </div>
  );
}

const READY_PRICE_LABELS: Record<PriceOption["choice"], string> = {
  margin: "recomendado",
  suggested: "do fornecedor",
};

function ReadyPrices({
  options,
  choice,
  onChoose,
}: {
  readonly options: readonly PriceOption[];
  readonly choice: PriceChoice;
  readonly onChoose: (choice: PriceChoice) => void;
}) {
  if (options.length === 0) {
    return null;
  }
  return (
    <fieldset className="grid auto-cols-fr grid-flow-col gap-2">
      <legend className="sr-only">Preços prontos</legend>
      {options.map((option) => (
        <button
          key={option.choice}
          type="button"
          aria-pressed={option.choice === choice}
          onClick={() => onChoose(option.choice)}
          className="min-h-14 rounded-xl bg-muted px-2 py-2 text-center ring-2 ring-transparent transition-colors outline-none hover:bg-muted/70 focus-visible:ring-ring aria-pressed:bg-brand/10 aria-pressed:ring-brand-strong"
        >
          <span className="block font-semibold tabular-nums">{formatCents(option.priceCents)}</span>{" "}
          <span className="block text-sm text-muted-foreground">
            {READY_PRICE_LABELS[option.choice]}
          </span>
        </button>
      ))}
    </fieldset>
  );
}

/** Right under the price: what she earns with it, or what is wrong and the lowest price that pays. */
function PriceResult({
  message,
  estimate,
}: {
  readonly message: string | null;
  readonly estimate: ProfitEstimate | null;
}) {
  return (
    <div
      id="price-result"
      aria-live="polite"
      className={cn(
        "rounded-xl px-4 py-3 text-sm font-medium",
        message === null ? "bg-brand/10" : "bg-destructive/10 text-destructive",
      )}
    >
      {message === null ? <ProfitSentence estimate={estimate} /> : <p>{message}</p>}
    </div>
  );
}

function ProfitSentence({ estimate }: { readonly estimate: ProfitEstimate | null }) {
  if (estimate === null) {
    return <p>Digite o preço para ver quanto você ganha.</p>;
  }
  const amount = (
    <span className={cn("font-semibold", profitTone(estimate.profitCents, estimate.marginPercent))}>
      {formatCents(Math.abs(estimate.profitCents))}
    </span>
  );
  if (estimate.profitCents < 0) {
    return <p>Com esse preço você perde {amount} em cada venda.</p>;
  }
  return <p>Você ganha {amount} em cada venda.</p>;
}
