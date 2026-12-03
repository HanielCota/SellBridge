import { Tuning2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { MAX_PROFIT_MARGIN_PERCENT, MIN_PROFIT_MARGIN_PERCENT } from "@sellbridge/shared/schemas";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import {
  MARGIN_RANGE_MESSAGE,
  parseMarginPercent,
  type usePriceOverrides,
  type usePriceRuleDraft,
} from "@/features/catalog/use-price-rule-draft";
import type { SaleChannels } from "@/features/listings/profit";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "./bulk-publish-parts";
import { PriceReceipt } from "./price-receipt";

const DecreaseIcon = ACTION_ICONS.decrease.icon;
const IncreaseIcon = ACTION_ICONS.increase.icon;
const MARGIN_STEP = 5;

type RuleKind = ReturnType<typeof usePriceRuleDraft>["kind"];

const RULE_OPTIONS: { kind: RuleKind; label: string }[] = [
  { kind: "margin", label: "Margem" },
  { kind: "suggested", label: "Sugerido pelo fornecedor" },
];

/** Segmented control cut out of a muted track, like the period filter. */
function RuleSegments({
  kind,
  onKindChange,
}: {
  kind: RuleKind;
  onKindChange: (kind: RuleKind) => void;
}) {
  return (
    <div className="p-2">
      <div className="flex h-9 items-center gap-0.5 rounded-[0.625rem] bg-muted p-1">
        {RULE_OPTIONS.map((option) => (
          <label
            key={option.kind}
            className={cn(
              "flex h-7 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-xs font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-150 hover:text-foreground",
              "has-checked:bg-selected has-checked:text-selected-foreground has-checked:shadow-sm",
              "has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            )}
          >
            <input
              type="radio"
              name="price-rule"
              checked={kind === option.kind}
              onChange={() => onKindChange(option.kind)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}

function clampMargin(percent: number): number {
  return Math.min(MAX_PROFIT_MARGIN_PERCENT, Math.max(MIN_PROFIT_MARGIN_PERCENT, percent));
}

/**
 * Minus, typed percentage and plus in one muted box, stepping by 5 within the allowed range. The
 * buttons are named after `stepNoun`, not `label`, so a label lookup finds only the input.
 */
function PercentStepper({
  label,
  stepNoun,
  percent,
  onPercentChange,
}: {
  label: string;
  stepNoun: string;
  percent: string;
  onPercentChange: (percent: string) => void;
}) {
  const current = Number.parseInt(percent, 10) || 0;
  const step = (delta: number) => onPercentChange(String(clampMargin(current + delta)));
  return (
    <div className="flex shrink-0 items-center rounded-xl bg-muted p-0.5">
      <Hint label={ACTION_ICONS.decrease.hint} openOnTap={false}>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Diminuir ${stepNoun}`}
          disabled={current <= MIN_PROFIT_MARGIN_PERCENT}
          onClick={() => step(-MARGIN_STEP)}
        >
          <Icon icon={DecreaseIcon} aria-hidden="true" />
        </Button>
      </Hint>
      <span className="flex items-center rounded-md text-sm font-medium tabular-nums has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
        <input
          aria-label={label}
          inputMode="numeric"
          value={percent}
          onChange={(event) => onPercentChange(event.target.value.replace(/\D/g, ""))}
          // 17px on phones: iOS zooms into any field under 16px when it gets focus.
          className="w-9 rounded-md bg-transparent text-right text-body outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:w-8 sm:text-sm"
        />
        %
      </span>
      <Hint label={ACTION_ICONS.increase.hint} openOnTap={false}>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`Aumentar ${stepNoun}`}
          disabled={current >= MAX_PROFIT_MARGIN_PERCENT}
          onClick={() => step(MARGIN_STEP)}
        >
          <Icon icon={IncreaseIcon} aria-hidden="true" />
        </Button>
      </Hint>
    </div>
  );
}

function MarginStepper({
  percent,
  onPercentChange,
  percentValid,
  hint,
}: {
  percent: string;
  onPercentChange: (percent: string) => void;
  percentValid: boolean;
  hint: string;
}) {
  return (
    <div className="space-y-1 px-3.5 py-2.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">Margem de lucro</p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <PercentStepper
          label="Margem de lucro"
          stepNoun="margem"
          percent={percent}
          onPercentChange={onPercentChange}
        />
      </div>
      <div className="min-h-4">
        {percentValid ? null : <p className="text-xs text-destructive">{MARGIN_RANGE_MESSAGE}</p>}
      </div>
    </div>
  );
}

/**
 * Lets the product on screen leave the shared margin. Collapsed it is one quiet link; once
 * used it shows its own stepper and the shared value it replaced.
 */
function ProductMarginAdjust({
  sharedPercent,
  percent,
  onPercentChange,
  onReset,
}: {
  sharedPercent: string;
  percent: string | undefined;
  onPercentChange: (percent: string) => void;
  onReset: () => void;
}) {
  if (percent === undefined) {
    return (
      <button
        type="button"
        onClick={() => onPercentChange(sharedPercent)}
        className="flex items-center gap-1.5 rounded-md text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Icon icon={Tuning2Icon} className="size-3.5" aria-hidden="true" />
        Usar outra margem neste produto
      </button>
    );
  }
  const valid = parseMarginPercent(percent) !== null;
  return (
    <div className="space-y-1 rounded-xl bg-background/60 px-3 py-2 ring-1 ring-border">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">Margem deste produto</p>
          <p className="text-xs text-muted-foreground">
            Padrão {sharedPercent}% ·{" "}
            <button
              type="button"
              onClick={onReset}
              className="rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Voltar ao padrão
            </button>
          </p>
        </div>
        <PercentStepper
          label="Margem deste produto"
          stepNoun="margem do produto"
          percent={percent}
          onPercentChange={onPercentChange}
        />
      </div>
      <div className="min-h-4">
        {valid ? null : <p className="text-xs text-destructive">{MARGIN_RANGE_MESSAGE}</p>}
      </div>
    </div>
  );
}

/** What the margin means, or how many products still follow the shared one. */
function marginHint(total: number, adjusted: number): string {
  if (adjusted === 0) {
    return "O que sobra depois das taxas · preço termina em ,90";
  }
  return `Vale para ${total - adjusted} de ${total} produtos · preço termina em ,90`;
}

export function PriceRulePicker({
  products,
  draft,
  overrides,
  channels,
}: {
  products: SellableCatalogProduct[];
  draft: ReturnType<typeof usePriceRuleDraft>;
  overrides: ReturnType<typeof usePriceOverrides>;
  /** The channels of the chosen stores: the receipt shows the one that leaves the least. */
  channels: SaleChannels;
}) {
  const isMargin = draft.kind === "margin";
  const ruleFor = (product: SellableCatalogProduct) =>
    (isMargin ? overrides.rules[product.id] : undefined) ?? draft.rule;
  // The margin the preview really applies: a half-typed shared value falls back to the default.
  const sharedPercent = draft.rule.kind === "margin" ? String(draft.rule.percent) : draft.percent;
  const adjust = (product: SellableCatalogProduct) => (
    <ProductMarginAdjust
      sharedPercent={sharedPercent}
      percent={overrides.percentFor(product.id)}
      onPercentChange={(percent) => overrides.setPercent(product.id, percent)}
      onReset={() => overrides.clear(product.id)}
    />
  );
  return (
    <SettingsGroup title="Preço de venda">
      <RuleSegments kind={draft.kind} onKindChange={draft.setKind} />
      {isMargin ? (
        <MarginStepper
          percent={draft.percent}
          onPercentChange={draft.setPercent}
          percentValid={draft.percentValid}
          hint={marginHint(products.length, overrides.count)}
        />
      ) : null}
      <PriceReceipt
        products={products}
        channels={channels}
        ruleFor={ruleFor}
        adjust={isMargin && products.length > 1 ? adjust : undefined}
      />
    </SettingsGroup>
  );
}
