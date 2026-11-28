import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { MAX_CUSTOM_DAYS, REPORT_TIME_ZONE } from "@sellbridge/shared/period-range";
import { PERIOD_PRESETS, type PeriodPreset, type PeriodSearch } from "@sellbridge/shared/schemas";

/** The fixed presets, plus "all" (no date limit) on screens of work to do, like operations. */
type PeriodChoice = PeriodPreset | "all";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  useCallback,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { useActiveIndicator } from "@/components/data/use-active-indicator";
import {
  TRACK_CLASSES,
  TRACK_FALLBACK_PILL_CLASSES,
  TRACK_OPTION_CLASSES,
  TrackPill,
} from "@/components/data/track-pill";
import { useOptimisticChoice } from "@/hooks/use-optimistic-choice";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  addDays,
  daysBetween,
  RangeCalendar,
  startOfMonth,
  type DateRange,
} from "@/components/ui/range-calendar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL_STORES = "__all__";

/** Short labels for the segmented control (the long ones live in PERIOD_LABELS). */
const SEGMENT_LABELS: Record<PeriodChoice, string> = {
  all: "Tudo",
  today: "Hoje",
  "7d": "7 dias",
  "30d": "30 dias",
  "90d": "90 dias",
  "180d": "6 meses",
  "365d": "12 meses",
  custom: "Personalizado",
};

/**
 * Phone labels, so every period fits inside the chart card without a hidden scroll. "Personalizado"
 * is only its calendar icon there: with "Hoje" added, the word no longer fit on a 390px phone.
 */
const COMPACT_LABELS: Record<PeriodChoice, string> = {
  all: "Tudo",
  today: "Hoje",
  "7d": "7d",
  "30d": "30d",
  "90d": "90d",
  "180d": "6m",
  "365d": "12m",
  custom: "",
};

interface PeriodFiltersProps<Period extends PeriodChoice> {
  search: Pick<PeriodSearch, "from" | "to" | "store"> & { period: Period };
  /** The periods offered, in order; reports use the fixed presets. */
  presets?: readonly Period[];
  /** The store choice of the reseller's reports; left out where there is no store to pick. */
  stores?: { id: string; name: string }[];
  /** Controls of the screen's own, beside the period (the supplier home's product filter). */
  extra?: ReactNode;
  resolvedFrom: string;
  resolvedTo: string;
  onChange: (
    patch: Partial<Pick<PeriodSearch, "from" | "to" | "store"> & { period: Period }>,
  ) => void;
}

export function PeriodFilters<Period extends PeriodChoice>({
  search,
  presets,
  stores,
  extra,
  resolvedFrom,
  resolvedTo,
  onChange,
}: PeriodFiltersProps<Period>) {
  // Opens the calendar right away when the user picks "Personalizado", not on page load.
  const [openCalendar, setOpenCalendar] = useState(false);
  const offered: readonly PeriodChoice[] = presets ?? PERIOD_PRESETS;
  const isOffered = (value: PeriodChoice): value is Period => offered.includes(value);
  const customPeriod = search.period === "custom" ? search.period : null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodSegments
          period={search.period}
          presets={offered}
          onPeriodChange={(period) => {
            if (!isOffered(period)) return;
            setOpenCalendar(period === "custom");
            onChange(
              period === "custom"
                ? { period, from: resolvedFrom, to: resolvedTo }
                : { period, from: undefined, to: undefined },
            );
          }}
        />
        {stores === undefined ? null : (
          <StoreSelect
            store={search.store}
            stores={stores}
            onStoreChange={(store) => onChange({ store })}
          />
        )}
        {extra}
      </div>
      {customPeriod ? (
        <CustomRange
          key={`${resolvedFrom}-${resolvedTo}`}
          from={resolvedFrom}
          to={resolvedTo}
          defaultOpen={openCalendar}
          onOpenChange={setOpenCalendar}
          onApply={(from, to) => onChange({ period: customPeriod, from, to })}
        />
      ) : null}
    </div>
  );
}

/** The period's name: in full on wider screens, short on a phone. */
function SegmentLabel({ preset }: { preset: PeriodChoice }) {
  return (
    <>
      <span className="max-sm:hidden">{SEGMENT_LABELS[preset]}</span>
      <span className="sm:hidden" aria-hidden="true">
        {COMPACT_LABELS[preset]}
      </span>
    </>
  );
}

const CustomPeriodIcon = ACTION_ICONS.customPeriod.icon;

/** Keeps each option measurable by the sliding pill while it is mounted. */
function registerOption(options: RefObject<Map<PeriodChoice, HTMLElement>>, preset: PeriodChoice) {
  return (node: HTMLElement | null) => {
    if (!node) {
      options.current.delete(preset);
      return;
    }
    options.current.set(preset, node);
  };
}

/** One-click period choice: native radios styled as a segmented control. */
function PeriodSegments({
  period,
  presets,
  onPeriodChange,
}: {
  period: PeriodChoice;
  presets: readonly PeriodChoice[];
  onPeriodChange: (period: PeriodChoice) => void;
}) {
  const chosen = useOptimisticChoice(period);
  const containerRef = useRef<HTMLFieldSetElement>(null);
  const optionRefs = useRef(new Map<PeriodChoice, HTMLElement>());
  const indicator = useActiveIndicator(chosen.value, containerRef, optionRefs);
  // Off until the first pick, so the pill lands in place on load instead of sliding in.
  const [canAnimate, setCanAnimate] = useState(false);
  return (
    // min-w-0: a fieldset is as wide as its content by default, which defeats w-full and the scroll.
    <fieldset ref={containerRef} className={cn(TRACK_CLASSES, "w-full sm:inline-flex sm:w-auto")}>
      <legend className="sr-only">Período</legend>
      {indicator ? <TrackPill box={indicator} canAnimate={canAnimate} /> : null}
      {presets.map((preset) => (
        <Hint
          key={preset}
          label={preset === "custom" ? ACTION_ICONS.customPeriod.hint : undefined}
          openOnTap={false}
        >
          <label
            ref={registerOption(optionRefs, preset)}
            className={cn(
              TRACK_OPTION_CLASSES,
              "flex-1 px-2.5 sm:flex-none sm:px-3.5",
              // Unchosen periods answer the pointer with a faint pill of their own.
              "not-has-checked:hover:bg-foreground/[0.06] has-checked:text-selected-foreground has-checked:hover:text-selected-foreground",
              // Before the first measure (SSR, hydration) the chosen period paints its own pill.
              !indicator && preset === chosen.value && TRACK_FALLBACK_PILL_CLASSES,
              "has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            )}
          >
            {preset === "custom" ? (
              <Icon icon={CustomPeriodIcon} className="size-4 sm:size-3.5" aria-hidden="true" />
            ) : null}
            <input
              type="radio"
              name="period"
              value={preset}
              checked={preset === chosen.value}
              onChange={() => {
                setCanAnimate(true);
                chosen.choose(preset);
                onPeriodChange(preset);
              }}
              aria-label={SEGMENT_LABELS[preset]}
              className="sr-only"
            />
            <SegmentLabel preset={preset} />
          </label>
        </Hint>
      ))}
    </fieldset>
  );
}

function StoreSelect({
  store,
  stores,
  onStoreChange,
}: {
  store: PeriodSearch["store"];
  stores: NonNullable<PeriodFiltersProps<PeriodChoice>["stores"]>;
  onStoreChange: (store: string | undefined) => void;
}) {
  return (
    <Select
      value={store ?? ALL_STORES}
      onValueChange={(value) => onStoreChange(value === ALL_STORES ? undefined : value)}
    >
      <SelectTrigger aria-label="Loja" className="w-full min-w-44 rounded-full sm:w-auto">
        <SelectValue>
          {stores.find((option) => option.id === store)?.name ?? "Todas as lojas"}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_STORES}>Todas as lojas</SelectItem>
        {stores.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const rangeFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function isoTime(iso: string): number {
  return Date.parse(`${iso}T00:00:00.000Z`);
}

/** Today's calendar date in Brazil, the same calendar the reports use. */
function brazilToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: REPORT_TIME_ZONE }).format(new Date());
}

/**
 * Node and browsers ship different ICU data: one separates "1 – 30" with thin spaces, the
 * other with plain ones. Normalizing keeps the server HTML equal to the client render.
 */
function formatRange(from: string, to: string): string {
  return rangeFormatter.formatRange(isoTime(from), isoTime(to)).replace(/\s+/g, " ");
}

function rangeShortcuts(today: string): { label: string; from: string; to: string }[] {
  const lastMonthStart = startOfMonth(today, -1);
  return [
    // Left to right like the calendar itself: past → present, then the wider span.
    { label: "Mês passado", from: lastMonthStart, to: addDays(startOfMonth(today), -1) },
    { label: "Este mês", from: startOfMonth(today), to: today },
    { label: "Este ano", from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
}

/**
 * Keeps the calendar inside the card it opens from, never over the cards around it. It is taller
 * than the room under the date field, so on wide cards it opens beside the field, over the chart,
 * and slides up or down to stay inside. Phones have the card's full height below the field; if
 * even that is short, the calendar scrolls inside itself.
 */
function useCalendarInsideCard() {
  const isMobile = useIsMobile();
  const [card, setCard] = useState<Element | null>(null);
  const trackCard = useCallback((trigger: HTMLButtonElement | null) => {
    setCard(trigger?.closest("section") ?? null);
  }, []);
  const placement = {
    side: isMobile ? "bottom" : "right",
    align: "start",
    collisionBoundary: card,
    collisionPadding: 12,
    className:
      "max-h-(--radix-popover-content-available-height) overflow-y-auto overscroll-contain",
  } as const;
  return { trackCard, placement };
}

/** Trigger showing the applied range; the popover edits a draft until "Aplicar". */
function CustomRange({
  from,
  to,
  defaultOpen,
  onApply,
  onOpenChange,
}: {
  from: string;
  to: string;
  defaultOpen: boolean;
  onApply: (from: string, to: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<DateRange>({ from, to });
  const today = brazilToday();
  const { trackCard, placement } = useCalendarInsideCard();

  function changeOpen(next: boolean) {
    if (next) {
      setDraft({ from, to });
    }
    setOpen(next);
    onOpenChange(next);
  }

  function apply() {
    if (draft.to === null) {
      return;
    }
    changeOpen(false);
    onApply(draft.from, draft.to);
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild ref={trackCard}>
        <RangeTrigger from={from} to={to} />
      </PopoverTrigger>
      <PopoverContent
        aria-label="Escolher período"
        {...placement}
        onOpenAutoFocus={focusSelectedDay}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            // Stops the focused day from also being "clicked" by the same Enter.
            event.preventDefault();
            apply();
          }
        }}
      >
        <RangeShortcuts today={today} draft={draft} onPick={setDraft} />
        <RangeCalendar
          value={draft}
          onChange={setDraft}
          max={today}
          maxDays={MAX_CUSTOM_DAYS}
          today={today}
        />
        <RangeFooter draft={draft} onCancel={() => changeOpen(false)} onApply={apply} />
      </PopoverContent>
    </Popover>
  );
}

/** Keyboard users land on the selected day, ready to use the arrows. */
function focusSelectedDay(event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) {
    return;
  }
  const day = event.currentTarget.querySelector<HTMLElement>('[role="grid"] button[tabindex="0"]');
  if (day) {
    event.preventDefault();
    day.focus();
  }
}

/** Radix passes the trigger props and ref through `asChild`, so they are forwarded here. */
function RangeTrigger({
  from,
  to,
  ...props
}: { from: string; to: string } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={`Período personalizado: ${formatRange(from, to)}. Alterar datas`}
      className="flex h-10 w-full items-center gap-2.5 rounded-xl border border-field-border bg-field pr-3 pl-3.5 text-sm tabular-nums transition-[border-color,box-shadow,background-color,transform] duration-100 outline-none select-none hover:bg-[color-mix(in_oklch,var(--field),var(--foreground)_3%)] focus-visible:border-brand-strong focus-visible:ring-4 focus-visible:ring-brand/20 active:scale-[0.98] aria-expanded:border-brand-strong motion-reduce:active:scale-100 sm:w-auto sm:self-start"
      {...props}
    >
      <Icon
        icon={CustomPeriodIcon}
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span className="truncate">{formatRange(from, to)}</span>
      <Icon
        icon={ArrowDown01Icon}
        className="ml-auto size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    </button>
  );
}

function RangeShortcuts({
  today,
  draft,
  onPick,
}: {
  today: string;
  draft: DateRange;
  onPick: (range: DateRange) => void;
}) {
  return (
    <div className="mb-3 flex gap-1.5">
      {rangeShortcuts(today).map((shortcut) => {
        const active = draft.from === shortcut.from && draft.to === shortcut.to;
        return (
          <button
            key={shortcut.label}
            type="button"
            aria-pressed={active}
            onClick={() => onPick({ from: shortcut.from, to: shortcut.to })}
            className="h-7 rounded-full bg-muted px-3 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand active:scale-95 aria-pressed:bg-brand/15 aria-pressed:text-foreground motion-reduce:active:scale-100"
          >
            {shortcut.label}
          </button>
        );
      })}
    </div>
  );
}

/** Fixed width and two fixed rows: the popover never resizes as the summary changes. */
function RangeFooter({
  draft,
  onCancel,
  onApply,
}: {
  draft: DateRange;
  onCancel: () => void;
  onApply: () => void;
}) {
  const complete = draft.to !== null;
  const days = complete ? daysBetween(draft.from, draft.to ?? draft.from) + 1 : 0;
  return (
    <div className="mt-3 w-[17.5rem] border-t border-field-border pt-3">
      <p
        aria-live="polite"
        className="flex h-5 items-baseline justify-between gap-3 px-1 text-sm tabular-nums"
      >
        {complete ? (
          <>
            <span className="truncate font-medium">
              {formatRange(draft.from, draft.to ?? draft.from)}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {days === 1 ? "1 dia" : `${days} dias`}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">Escolha o último dia</span>
        )}
      </p>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button size="sm" disabled={!complete} onClick={onApply}>
          Aplicar
        </Button>
      </div>
    </div>
  );
}
