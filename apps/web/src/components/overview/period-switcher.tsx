import { AltArrowDownIcon } from "@/components/icons/solar";
import { useRef, useState } from "react";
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

const SEGMENT_CLASS_NAME =
  "h-9 rounded-lg px-3 text-footnote font-medium whitespace-nowrap text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-selected aria-pressed:text-selected-foreground aria-pressed:shadow-sm";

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
  return (
    <fieldset className="inline-flex h-11 min-w-0 items-center rounded-xl bg-muted p-1">
      <legend className="sr-only">Período</legend>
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
 * The period as segments (Hoje, 7, 30 and 90 dias, "Mais"), the store beside it, and the dates
 * under them once "Escolher datas" is picked.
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
    <div className="flex flex-col gap-2 lg:items-end">
      <div className="flex flex-wrap items-center gap-2">
        <QuickPeriods period={chosen.value} onPick={pick} />
        {stores.length > 1 ? (
          <StoreSelect
            store={search.store}
            stores={stores}
            onStoreChange={(store) => onChange({ store })}
          />
        ) : null}
      </div>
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
    </div>
  );
}
