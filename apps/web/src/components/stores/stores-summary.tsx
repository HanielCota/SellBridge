import { BillIcon, DangerCircleIcon, ShopIcon, TagPriceIcon } from "@/components/icons/solar";
import { formatCents } from "@sellbridge/shared/money";
import { Icon, type IconData } from "@/components/icons/icon";
import type { StoresTotals } from "@/features/stores/store-card-state";
import { cn } from "@/lib/utils";

const COUNT = new Intl.NumberFormat("pt-BR");

const COMPACT_MONEY = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

interface SummaryFigure {
  label: string;
  value: string;
  detail: string;
  icon: IconData;
  tone: "brand" | "neutral" | "warning";
}

const ICON_TONES: Readonly<Record<SummaryFigure["tone"], string>> = {
  brand: "bg-brand/14 text-brand-text",
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-amber-500/14 text-amber-700 dark:text-amber-400",
};

function storesDetail(totals: StoresTotals): string {
  if (totals.needAttention > 0) {
    return totals.needAttention === 1
      ? "1 precisa de você"
      : `${COUNT.format(totals.needAttention)} precisam de você`;
  }
  return totals.connected === totals.total ? "Todas atualizando" : `de ${totals.total} no total`;
}

function summaryFigures(totals: StoresTotals): SummaryFigure[] {
  return [
    {
      label: "Lojas conectadas",
      value: COUNT.format(totals.connected),
      detail: storesDetail(totals),
      icon: totals.needAttention > 0 ? DangerCircleIcon : ShopIcon,
      tone: totals.needAttention > 0 ? "warning" : "brand",
    },
    {
      label: "Publicações ativas",
      value: COUNT.format(totals.liveListings),
      detail: "Somando todas as lojas",
      icon: TagPriceIcon,
      tone: "neutral",
    },
    {
      label: "Vendas",
      value: COUNT.format(totals.orders),
      detail: "Nos últimos 30 dias",
      icon: BillIcon,
      tone: "neutral",
    },
  ];
}

function FigureTile({ figure }: { figure: SummaryFigure }) {
  return (
    <div className="relative min-w-0 ps-15 pe-3 pb-3 lg:py-3">
      <dt className="text-footnote text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "absolute start-3 top-0 flex size-9 items-center justify-center rounded-xl lg:top-3",
            ICON_TONES[figure.tone],
          )}
        >
          <Icon icon={figure.icon} className="size-[18px]" />
        </span>
        {figure.label}
      </dt>
      <dd className="font-heading text-2xl leading-tight font-semibold tracking-tight tabular-nums">
        {figure.value}
      </dd>
      <dd className="truncate text-footnote text-muted-foreground">{figure.detail}</dd>
    </div>
  );
}

/** The revenue leads: it is the one figure every store adds up to. */
function RevenueTile({ revenueCents }: { revenueCents: number }) {
  return (
    <div className="min-w-0 rounded-2xl bg-brand/10 p-4 sm:col-span-2 lg:col-span-1">
      <dt className="text-footnote font-medium text-brand-text">Receita das lojas</dt>
      <dd className="font-heading text-3xl leading-tight font-semibold tracking-tight tabular-nums">
        <span aria-hidden="true">{COMPACT_MONEY.format(revenueCents / 100)}</span>
        <span className="sr-only">{formatCents(revenueCents)}</span>
      </dd>
      <dd className="text-footnote text-muted-foreground">Nos últimos 30 dias</dd>
    </div>
  );
}

/** The account's stores at a glance: revenue first, then how many sync, list and sell. */
export function StoresSummary({ totals }: { totals: StoresTotals }) {
  return (
    <section
      aria-label="Resumo das lojas"
      className="motion-rise surface-card rounded-3xl bg-card p-2"
    >
      <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] lg:items-center">
        <RevenueTile revenueCents={totals.revenueCents} />
        {summaryFigures(totals).map((figure) => (
          <FigureTile key={figure.label} figure={figure} />
        ))}
      </dl>
    </section>
  );
}
