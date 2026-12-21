import {
  SUPPLIER_ORDER_SIDE_TABS,
  SUPPLIER_ORDER_STAGES,
  SUPPLIER_ORDER_TAB_LABELS,
  type SupplierOrderTab,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { cn } from "@/lib/utils";

/** Shorter names for a phone's sliding row; the full name stays for screen readers. */
const SHORT_LABELS: Partial<Record<SupplierOrderTab, string>> = {
  accepted: "Imprimir",
  ready: "Prontos",
};

type Counts = Partial<Record<SupplierOrderTab, number>> | undefined;

function CountBadge({
  tab,
  count,
  active,
}: {
  tab: SupplierOrderTab;
  count: number | undefined;
  active: boolean;
}) {
  if (tab === "closed" || count === undefined) return null;
  const alarming = tab === "problem" && count > 0;
  return (
    <span
      className={cn(
        "min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums",
        alarming && "bg-destructive text-white",
        !alarming && active && "bg-foreground text-background",
        !alarming && !active && "bg-foreground/[0.07] text-foreground",
      )}
    >
      {count}
    </span>
  );
}

/**
 * One tab: its name and count, the open one marked by an underline and a bolder name, never by a
 * strong fill (the strongest color on the page belongs to its one action, the next step's button).
 */
function OrderTab({
  tab,
  count,
  active,
  onPick,
}: {
  tab: SupplierOrderTab;
  count: number | undefined;
  active: boolean;
  onPick: () => void;
}) {
  const label = SUPPLIER_ORDER_TAB_LABELS[tab];
  const short = SHORT_LABELS[tab];
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={cn(
        "-mb-px inline-flex min-h-12 shrink-0 items-center justify-center gap-2 border-b-[3px] px-2.5 text-sm whitespace-nowrap transition-colors focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none",
        active
          ? "border-foreground font-bold text-foreground"
          : "border-transparent font-semibold text-foreground/75 hover:border-foreground/20 hover:text-foreground",
      )}
    >
      {short === undefined ? (
        label
      ) : (
        <>
          <span className="sr-only sm:not-sr-only">{label}</span>
          <span aria-hidden="true" className="sm:hidden">
            {short}
          </span>
        </>
      )}
      <CountBadge tab={tab} count={count} active={active} />
    </button>
  );
}

function StageArrow() {
  return (
    <span aria-hidden="true" className="hidden shrink-0 text-muted-foreground/70 sm:inline">
      ›
    </span>
  );
}

/** "A fazer" (every queue parcel) only shows while a link from the home opened it. */
function sideTabsFor(value: SupplierOrderTab): readonly SupplierOrderTab[] {
  return value === "todo" ? ["todo", ...SUPPLIER_ORDER_SIDE_TABS] : SUPPLIER_ORDER_SIDE_TABS;
}

/**
 * The supplier's tabs as one row with counts: the three stages in their order, then "Com
 * problema" and "Encerrados" after a divider. On a phone the two groups take a row each, so
 * "Com problema" never hides off screen.
 */
export function StageBlocks({
  value,
  counts,
  onChange,
}: {
  value: SupplierOrderTab;
  counts: Counts;
  onChange: (tab: SupplierOrderTab) => void;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:gap-1 sm:border-b sm:border-border">
      <nav
        aria-label="Etapas"
        className="flex items-center gap-1 border-b border-border sm:shrink-0 sm:border-b-0"
      >
        {SUPPLIER_ORDER_STAGES.map((stage, index) => (
          <span
            key={stage}
            className="flex flex-1 items-center gap-1 sm:flex-none [&>button]:flex-1"
          >
            {index === 0 ? null : <StageArrow />}
            <OrderTab
              tab={stage}
              count={counts?.[stage]}
              active={value === stage}
              onPick={() => onChange(stage)}
            />
          </span>
        ))}
      </nav>
      <span
        aria-hidden="true"
        className="mx-3 hidden h-7 w-0.5 shrink-0 rounded-full bg-foreground/30 sm:block"
      />
      <fieldset
        className="m-0 flex min-w-0 items-center gap-1 border-0 border-b border-border p-0 sm:shrink-0 sm:border-b-0"
        aria-label="Outros pedidos"
      >
        {sideTabsFor(value).map((tab) => (
          <OrderTab
            key={tab}
            tab={tab}
            count={counts?.[tab]}
            active={value === tab}
            onPick={() => onChange(tab)}
          />
        ))}
      </fieldset>
    </div>
  );
}
