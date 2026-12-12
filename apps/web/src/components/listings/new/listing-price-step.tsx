import { ProfitSentence } from "./profit-sentence";
import { formatCents, formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { firstErrorMessage } from "@/components/form/form-field";
import { Label } from "@/components/ui/label";
import {
  OPENING_MARGIN_PERCENT,
  type PriceChoice,
  type PriceOption,
  readyPrices,
} from "@/features/listings/opening-price";
import { type SaleChannels } from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import { usePriceCheck, useFollowChoice } from "@/features/listings/use-listing-price";
import { type ListingFormApi } from "@/features/listings/use-listing-form";

export function ListingPriceStep({
  form,
  product,
  channels,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  return (
    <form.Subscribe selector={(state) => state.values.priceChoice}>
      {(priceChoice) => (
        <form.Field name="price">
          {(field) => (
            <PriceField
              product={product}
              channels={channels}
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

const CHOICE_LABELS: Record<PriceChoice, string> = {
  margin: `Margem ${OPENING_MARGIN_PERCENT}%`,
  suggested: "Sugerido pelo fornecedor",
  custom: "Outro valor",
};

const CHOICE_HINTS: Record<PriceChoice, string> = {
  margin: `Sobram ${OPENING_MARGIN_PERCENT}% da venda para você`,
  suggested: "O preço que o fornecedor recomenda",
  custom: "Digite o seu preço abaixo",
};

function PriceChoiceOption({
  choice,
  priceCents,
  checked,
  onSelect,
}: {
  readonly choice: PriceChoice;
  readonly priceCents: number | null;
  readonly checked: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <Label
      htmlFor={`price-choice-${choice}`}
      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-field-border bg-field px-3 py-2.5 font-normal transition-[border-color,background-color] duration-200 has-checked:border-brand-strong has-checked:bg-brand/5 dark:has-checked:border-brand"
    >
      <input
        type="radio"
        id={`price-choice-${choice}`}
        name="price-choice"
        checked={checked}
        onChange={onSelect}
        className="size-4 shrink-0 accent-brand-strong"
      />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{CHOICE_LABELS[choice]}</span>
        <span className="block text-xs text-muted-foreground">{CHOICE_HINTS[choice]}</span>
      </span>
      {priceCents === null ? null : (
        <span className="text-sm font-semibold tabular-nums">{formatCents(priceCents)}</span>
      )}
    </Label>
  );
}

/**
 * The one price control: the 30% price (chosen when the screen opens), the supplier's, or a
 * price of her own. The box always shows the price that goes out; typing in it means "Outro
 * valor".
 */
function PriceField({
  product,
  channels,
  value,
  choice,
  errors,
  onBlur,
  onChange,
  onChoiceChange,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly value: string;
  readonly choice: PriceChoice;
  readonly errors: readonly unknown[];
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const options = readyPrices(product, useFeeSchedule(), channels);
  useFollowChoice({ options, choice, value, onChange, onChoiceChange });
  const priceCents = parseBrlToCents(value);
  const { floorProblem } = usePriceCheck(priceCents, product, channels);
  const message = firstErrorMessage(errors) ?? floorProblem;
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-3 text-sm font-medium">Preço de venda</legend>
      <PriceChoices options={options} choice={choice} onChoiceChange={onChoiceChange} />
      <PriceInput
        product={product}
        channels={channels}
        value={value}
        message={message}
        onBlur={onBlur}
        onChange={onChange}
        onChoiceChange={onChoiceChange}
      />
    </fieldset>
  );
}

function PriceChoices({
  options,
  choice,
  onChoiceChange,
}: {
  readonly options: readonly PriceOption[];
  readonly choice: PriceChoice;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  return (
    <div className="grid gap-2">
      {options.map((option) => (
        <PriceChoiceOption
          key={option.choice}
          choice={option.choice}
          priceCents={option.priceCents}
          checked={choice === option.choice}
          onSelect={() => onChoiceChange(option.choice)}
        />
      ))}
      <PriceChoiceOption
        choice="custom"
        priceCents={null}
        checked={choice === "custom"}
        onSelect={() => {
          onChoiceChange("custom");
          document.getElementById("price")?.focus();
        }}
      />
    </div>
  );
}

function CurrencyPrefix() {
  return (
    <span
      className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-sm text-muted-foreground"
      aria-hidden="true"
    >
      R$
    </span>
  );
}

function PriceInput({
  product,
  channels,
  value,
  message,
  onBlur,
  onChange,
  onChoiceChange,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly value: string;
  readonly message: string | null;
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const priceCents = parseBrlToCents(value);
  return (
    <div className="grid gap-2">
      <Label htmlFor="price">Seu preço</Label>
      <div className="relative">
        <CurrencyPrefix />
        <input
          id="price"
          inputMode="decimal"
          autoComplete="off"
          // "1.000.000,00" plus room for a typo the field can still show and explain.
          maxLength={16}
          value={value}
          onChange={(event) => {
            onChoiceChange("custom");
            onChange(event.target.value.replace(/[^\d.,]/g, ""));
          }}
          onBlur={() => {
            const cents = parseBrlToCents(value);
            if (cents !== null && cents > 0) {
              onChange(formatCentsForInput(cents));
            }
            onBlur();
          }}
          aria-invalid={message ? true : undefined}
          aria-describedby={
            message ? "price-error price-profit price-hint" : "price-profit price-hint"
          }
          className="h-12 w-full rounded-xl border border-field-border bg-field pr-4 pl-11 text-lg font-semibold tabular-nums transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        />
      </div>
      <PriceFieldNote
        message={message}
        priceCents={priceCents}
        product={product}
        channels={channels}
      />
    </div>
  );
}

/**
 * Under the price: the profit it leaves and the unit cost, then what is wrong with it (on a
 * line kept for it). The cost stays on screen while the price is wrong, since it is what the
 * reseller needs to fix it.
 */
function PriceFieldNote({
  message,
  priceCents,
  product,
  channels,
}: {
  readonly message: string | null;
  readonly priceCents: number | null;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  return (
    <>
      <div className="space-y-0.5">
        <div id="price-profit">
          <ProfitSentence priceCents={priceCents} product={product} channels={channels} />
        </div>
        <p id="price-hint" className="text-xs text-muted-foreground">
          Seu custo: {formatCents(product.costCents)} por unidade.
        </p>
      </div>
      <div className="min-h-5">
        {message ? (
          <p id="price-error" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </div>
    </>
  );
}
