import {
  SUPPLIER_ORDER_SIDE_TABS,
  SUPPLIER_ORDER_STAGES,
  SUPPLIER_ORDER_TAB_LABELS,
  type SupplierOrderStage,
  type SupplierOrderTab,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { cn } from "@/lib/utils";

/**
 * What moves each stage, in one line. "Sozinho" only where it is true: the label print moves a
 * parcel to "Pronto para envio" on every channel, but only Mercado Livre's tracking marks the
 * dispatch (Shopee and TikTok Shop are marked by hand).
 */
const STAGE_CAPTIONS: Record<SupplierOrderStage, string> = {
  accepted: "pedidos pagos, aceitos sozinhos",
  ready: "muda sozinho ao imprimir",
  shipped: "Mercado Livre marca sozinho",
};

type Counts = Partial<Record<SupplierOrderTab, number>> | undefined;

/**
 * The open tab gets a soft fill and a bar under it, never the strong fill: the strongest color on
 * the page belongs to its one action (the next step's button).
 */
const TAB_CLASSES = cn(
  "relative min-h-11 text-start transition-colors focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none",
  "after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-transparent after:content-['']",
  "aria-pressed:bg-muted aria-pressed:after:bg-foreground",
  "hover:bg-muted/60",
);

function StageBlock({
  stage,
  count,
  active,
  onPick,
}: {
  stage: SupplierOrderStage;
  count: number | undefined;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={cn(
        TAB_CLASSES,
        "grid content-start gap-0.5 px-3 py-3 sm:px-5 sm:py-4",
        // The arrow between two stages: a rotated square cut by the next block's left edge.
        "[&+&]:border-s [&+&]:border-border [&+&]:before:absolute [&+&]:before:start-[-8px] [&+&]:before:top-1/2 [&+&]:before:z-10 [&+&]:before:size-3.5 [&+&]:before:-translate-y-1/2 [&+&]:before:rotate-45 [&+&]:before:border-e [&+&]:before:border-t [&+&]:before:border-border [&+&]:before:bg-card [&+&]:before:content-[''] rtl:[&+&]:before:-rotate-45 [&[aria-pressed=true]+&]:before:bg-muted",
      )}
    >
      <span className="text-2xl leading-tight font-bold tracking-tight tabular-nums">
        {count ?? "–"}
      </span>
      <span
        className={cn("text-sm leading-snug sm:text-base", active ? "font-bold" : "font-semibold")}
      >
        {SUPPLIER_ORDER_TAB_LABELS[stage]}
      </span>
      <span className="hidden text-sm leading-snug text-muted-foreground sm:block">
        {STAGE_CAPTIONS[stage]}
      </span>
    </button>
  );
}

function CountBadge({ tab, count }: { tab: SupplierOrderTab; count: number | undefined }) {
  if (tab === "closed" || count === undefined) return null;
  const alarming = tab === "problem" && count > 0;
  return (
    <span
      className={cn(
        "min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums",
        alarming ? "bg-destructive text-white" : "bg-foreground/[0.07]",
      )}
    >
      {count}
    </span>
  );
}

function SideTab({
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
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={cn(
        TAB_CLASSES,
        "flex flex-1 items-center justify-between gap-3 px-4 py-2 text-sm",
        "[&+&]:border-s [&+&]:border-border lg:[&+&]:border-s-0 lg:[&+&]:border-t",
        active ? "font-bold" : "font-semibold",
      )}
    >
      {SUPPLIER_ORDER_TAB_LABELS[tab]}
      <CountBadge tab={tab} count={count} />
    </button>
  );
}

/** "A fazer" (every queue parcel) only shows while a link from the home opened it. */
function sideTabsFor(value: SupplierOrderTab): readonly SupplierOrderTab[] {
  return value === "todo" ? ["todo", ...SUPPLIER_ORDER_SIDE_TABS] : SUPPLIER_ORDER_SIDE_TABS;
}

/**
 * The supplier's tabs in one card: the three stages as a trail, each with its count and what
 * moves it, then "Com problema" and "Encerrados" beside them (under them on a phone).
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
    <div className="surface-card grid overflow-hidden rounded-2xl bg-card lg:grid-cols-[1fr_minmax(12rem,auto)]">
      <nav aria-label="Etapas" className="grid grid-cols-3">
        {SUPPLIER_ORDER_STAGES.map((stage) => (
          <StageBlock
            key={stage}
            stage={stage}
            count={counts?.[stage]}
            active={value === stage}
            onPick={() => onChange(stage)}
          />
        ))}
      </nav>
      <fieldset
        className="m-0 flex min-w-0 border-0 border-t border-border p-0 lg:flex-col lg:border-t-0 lg:border-s"
        aria-label="Outros pedidos"
      >
        {sideTabsFor(value).map((tab) => (
          <SideTab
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
