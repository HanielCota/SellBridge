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
        "relative grid min-h-11 min-w-36 gap-0.5 border border-e-0 border-border bg-card px-5 py-3.5 text-start transition-colors first:rounded-s-2xl last:rounded-e-2xl last:border-e focus-visible:z-20 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:transition-none",
        // The arrow between two stages: a rotated square cut by the next block's left edge.
        "[&+&]:before:absolute [&+&]:before:start-[-9px] [&+&]:before:top-1/2 [&+&]:before:z-10 [&+&]:before:size-4 [&+&]:before:-translate-y-1/2 [&+&]:before:rotate-45 [&+&]:before:border-e [&+&]:before:border-t [&+&]:before:border-border [&+&]:before:bg-card [&+&]:before:content-[''] rtl:[&+&]:before:-rotate-45 [&[aria-pressed=true]+&]:before:border-selected [&[aria-pressed=true]+&]:before:bg-selected",
        active ? "bg-selected text-selected-foreground" : "hover:bg-foreground/[0.03]",
      )}
    >
      <span className="text-2xl leading-tight font-bold tracking-tight tabular-nums">
        {count ?? "–"}
      </span>
      <span className="font-semibold">{SUPPLIER_ORDER_TAB_LABELS[stage]}</span>
      <span
        className={cn(
          "text-footnote",
          active ? "text-selected-foreground/70" : "text-muted-foreground",
        )}
      >
        {STAGE_CAPTIONS[stage]}
      </span>
    </button>
  );
}

function SideLink({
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
  const alarming = tab === "problem" && count !== undefined && count > 0;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:transition-none",
        active
          ? "bg-selected text-selected-foreground"
          : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
      )}
    >
      {SUPPLIER_ORDER_TAB_LABELS[tab]}
      {tab === "closed" || count === undefined ? null : (
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
            alarming && !active ? "bg-destructive/10 text-destructive" : "bg-foreground/[0.06]",
            active && "bg-selected-foreground/15",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

/** "A fazer" (every queue parcel) only shows while a link from the home opened it. */
function sideTabsFor(value: SupplierOrderTab): readonly SupplierOrderTab[] {
  return value === "todo" ? ["todo", ...SUPPLIER_ORDER_SIDE_TABS] : SUPPLIER_ORDER_SIDE_TABS;
}

/**
 * The supplier's stages as a trail of blocks, each with its count and what moves it, then the
 * two places outside the trail ("Com problema", "Encerrados") as smaller links.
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
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
      <nav
        aria-label="Etapas"
        className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0"
      >
        <div className="grid grid-cols-[repeat(3,minmax(9.5rem,1fr))] lg:min-w-[36rem]">
          {SUPPLIER_ORDER_STAGES.map((stage) => (
            <StageBlock
              key={stage}
              stage={stage}
              count={counts?.[stage]}
              active={value === stage}
              onPick={() => onChange(stage)}
            />
          ))}
        </div>
      </nav>
      <fieldset className="m-0 flex min-w-0 gap-1 border-0 p-0" aria-label="Outros pedidos">
        {sideTabsFor(value).map((tab) => (
          <SideLink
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
