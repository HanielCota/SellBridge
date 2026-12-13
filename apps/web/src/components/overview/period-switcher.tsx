import { AltArrowDownIcon } from "@/components/icons/solar";
import { useLayoutEffect, useRef, useState } from "react";
import type { PeriodPreset, PeriodSearch } from "@sellbridge/shared/schemas";
import { Icon } from "@/components/icons/icon";
import { CustomRange, StoreSelect } from "@/components/reports/period-filters";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOptimisticChoice } from "@/hooks/use-optimistic-choice";
import { cn } from "@/lib/utils";

/** The periods people pick most, always in sight. */
const QUICK_PERIODS = [
  { value: "today", label: "Hoje" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
  { value: "90d", label: "90 dias" },
] as const satisfies readonly { value: PeriodPreset; label: string }[];

/** The rest, behind "Mais". */
const MORE_PERIODS = [
  { value: "180d", label: "6 meses" },
  { value: "custom", label: "Escolher datas" },
] as const satisfies readonly { value: PeriodPreset; label: string }[];

type PeriodPatch = Partial<Pick<PeriodSearch, "period" | "from" | "to" | "store">>;

/**
 * Until the sliding pill has measured where the chosen segment is (the server render, the first
 * paint), the chosen segment paints its own background; then the pill takes over.
 */
const SEGMENT_CLASS_NAME =
  "relative z-10 h-9 pointer-coarse:h-11 rounded-lg px-3 text-footnote font-medium whitespace-nowrap text-muted-foreground transition-[color,transform] duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] motion-reduce:active:scale-100 aria-pressed:text-selected-foreground group-data-[pill=off]/periods:aria-pressed:bg-selected group-data-[pill=off]/periods:aria-pressed:shadow-sm";

interface PillPlace {
  left: number;
  width: number;
}

/** Where the chosen segment sits inside the bar, re-read when the choice or the width changes. */
function usePillPlace() {
  const barRef = useRef<HTMLFieldSetElement>(null);
  const [place, setPlace] = useState<PillPlace | null>(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar === null) {
      return undefined;
    }
    const measure = () => {
      const chosen = bar.querySelector<HTMLElement>('[aria-pressed="true"]');
      setPlace(chosen === null ? null : { left: chosen.offsetLeft, width: chosen.offsetWidth });
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(bar);
    const chosenChanged = new MutationObserver(measure);
    chosenChanged.observe(bar, { subtree: true, attributeFilter: ["aria-pressed"] });
    return () => {
      resized.disconnect();
      chosenChanged.disconnect();
    };
  }, []);
  return { barRef, place };
}

/** One background that slides to the period just picked, so the click reads at once. */
function SlidingPill({ place }: { place: PillPlace }) {
  return (
    <span
      aria-hidden="true"
      className="absolute top-1 bottom-1 left-0 rounded-lg bg-selected shadow-sm transition-[transform,width] duration-250 ease-(--ease-out-strong) motion-reduce:transition-none"
      style={{ width: place.width, transform: `translateX(${place.left}px)` }}
    />
  );
}

function moreLabel(period: PeriodPreset): string {
  return MORE_PERIODS.find((option) => option.value === period)?.label ?? "Mais";
}

function MorePeriods({
  period,
  onPick,
}: {
  period: PeriodPreset;
  onPick: (period: PeriodPreset) => void;
}) {
  const active = MORE_PERIODS.some((option) => option.value === period);
  const openCalendarAfterClose = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-pressed={active}
          className={cn(SEGMENT_CLASS_NAME, "inline-flex items-center gap-1")}
        >
          {moreLabel(period)}
          <Icon icon={AltArrowDownIcon} className="size-3.5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!openCalendarAfterClose.current) {
            return;
          }

          // Hand focus to the calendar after the modal menu releases it.
          openCalendarAfterClose.current = false;
          event.preventDefault();
          onPick("custom");
        }}
      >
        <DropdownMenuRadioGroup
          value={period}
          onValueChange={(value) => {
            const option = MORE_PERIODS.find((candidate) => candidate.value === value);
            if (option?.value === "custom") {
              openCalendarAfterClose.current = true;
              return;
            }

            if (option !== undefined) {
              onPick(option.value);
            }
          }}
        >
          {MORE_PERIODS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuickPeriods({
  period,
  onPick,
}: {
  period: PeriodPreset;
  onPick: (period: PeriodPreset) => void;
}) {
  const { barRef, place } = usePillPlace();
  return (
    <fieldset
      ref={barRef}
      data-pill={place === null ? "off" : "on"}
      className="group/periods relative inline-flex h-11 min-w-0 items-center rounded-xl bg-muted p-1"
    >
      <legend className="sr-only">Período</legend>
      {place === null ? null : <SlidingPill place={place} />}
      {QUICK_PERIODS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={period === option.value}
          onClick={() => onPick(option.value)}
          className={SEGMENT_CLASS_NAME}
        >
          {option.label}
        </button>
      ))}
      <MorePeriods period={period} onPick={onPick} />
    </fieldset>
  );
}

/**
 * The period as segments (Hoje, 7, 30 and 90 dias, "Mais"), then on the same row the dates once
 * "Escolher datas" is picked and the store: one line of filters, like the reports.
 */
export function PeriodSwitcher({
  search,
  stores,
  resolvedFrom,
  resolvedTo,
  onChange,
}: {
  search: PeriodSearch;
  stores: { id: string; name: string }[];
  resolvedFrom: string;
  resolvedTo: string;
  onChange: (patch: PeriodPatch) => void;
}) {
  const chosen = useOptimisticChoice(search.period);
  const [openCalendar, setOpenCalendar] = useState(false);

  function pick(period: PeriodPreset) {
    chosen.choose(period);
    setOpenCalendar(period === "custom");
    if (period === "custom") {
      onChange({ period, from: resolvedFrom, to: resolvedTo });
      return;
    }
    onChange({ period, from: undefined, to: undefined });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 lg:ms-auto lg:shrink-0 lg:flex-nowrap lg:justify-end">
      <QuickPeriods period={chosen.value} onPick={pick} />
      {search.period === "custom" ? (
        <CustomRange
          key={`${resolvedFrom}-${resolvedTo}`}
          from={resolvedFrom}
          to={resolvedTo}
          defaultOpen={openCalendar}
          onOpenChange={setOpenCalendar}
          onApply={(from, to) => onChange({ period: "custom", from, to })}
        />
      ) : null}
      {stores.length > 1 ? (
        <StoreSelect
          store={search.store}
          stores={stores}
          onStoreChange={(store) => onChange({ store })}
        />
      ) : null}
    </div>
  );
}
