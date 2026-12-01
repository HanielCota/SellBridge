import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  SUPPLIER_PARCEL_STAGE_LABELS,
  SUPPLIER_PARCEL_STAGES,
  type SupplierParcelStageCounts,
} from "@sellbridge/shared/supplier-panel-sales";
import { TonePill, ToneStatus } from "@/components/data/tone-status";
import { BreakdownSection } from "@/components/reports/breakdown-section";
import type { SupplierSalesData } from "@/features/supplier-panel/sales/sales.queries";
import { formatStockUnits } from "@/features/supplier-panel/operation/operation-format";
import { PARCEL_STAGE_TABS } from "@/features/supplier-panel/sales/home-links";
import { stockForecast } from "@/features/supplier-panel/sales/stock-forecast";
import { cn } from "@/lib/utils";
import { HomePhoto } from "../home/home-list";

const count = new Intl.NumberFormat("pt-BR");

export const ROW_LINK_CLASSES =
  "flex min-h-11 items-center justify-between gap-3 rounded-md py-1 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50";

/** The arrow that says a row opens something, after its number. */
export function RowArrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-2", className)}>
      {children}
      <Icon
        icon={AltArrowRightIcon}
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    </span>
  );
}

function EmptyRows({ children }: { children: string }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

/**
 * Where the period's parcels are now, step by step (item 38). It takes the place of the
 * reseller's "Vendas por loja": the supplier sees the logistics, never the resellers' names.
 */
export function ParcelStagesCard({ stages }: { stages: SupplierParcelStageCounts }) {
  const total = SUPPLIER_PARCEL_STAGES.reduce((sum, stage) => sum + stages[stage], 0);
  return (
    <BreakdownSection
      title="Seus pedidos"
      to="/fornecedor/painel/pedidos"
      hint="Ver todos os pedidos dos revendedores"
      wholeCardLinks={false}
    >
      {total === 0 ? (
        <EmptyRows>Nenhum pedido no período.</EmptyRows>
      ) : (
        <ul className="divide-y text-sm">
          {SUPPLIER_PARCEL_STAGES.map((stage) => (
            <li key={stage}>
              <Link
                to="/fornecedor/painel/pedidos"
                search={{ tab: PARCEL_STAGE_TABS[stage] }}
                className={ROW_LINK_CLASSES}
              >
                {stage === "accept" && stages.accept > 0 ? (
                  <ToneStatus tone="warning" label={SUPPLIER_PARCEL_STAGE_LABELS.accept} />
                ) : (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {SUPPLIER_PARCEL_STAGE_LABELS[stage]}
                    {stage === "preparing" && stages.preparing > 0 ? (
                      <TonePill tone="success" label="com você" showDot={false} />
                    ) : null}
                  </span>
                )}
                <RowArrow>
                  <span className="font-medium tabular-nums">{count.format(stages[stage])}</span>
                </RowArrow>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </BreakdownSection>
  );
}

type TopProduct = SupplierSalesData["topProducts"][number];

function TopProductRow({ product }: { product: TopProduct }) {
  const forecast = stockForecast(product.daysLeft);
  // "Estoque para ~83 dias · 51 unidades": the forecast already says "estoque".
  const stockUnits = formatStockUnits(product.availableStock)?.replace(/ em estoque$/u, "") ?? null;
  return (
    <li>
      <Link
        to="/fornecedor/painel/produtos"
        search={{ product: product.productId }}
        className="flex items-center gap-3 rounded-md py-2.5 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <HomePhoto imageUrl={product.imageUrl} title={product.title} />
        <span className="min-w-0 flex-1 space-y-1">
          <span
            className="line-clamp-2 block text-sm font-medium wrap-anywhere"
            title={product.title}
          >
            {product.title}
          </span>
          {/* Wraps under a long forecast so it never runs into the price beside it. */}
          <ToneStatus
            tone={forecast.tone}
            label={stockUnits === null ? forecast.label : `${forecast.label} · ${stockUnits}`}
            className="whitespace-normal"
          />
        </span>
        <RowArrow>
          <span className="text-right">
            <span className="block text-sm font-medium tabular-nums">
              {count.format(product.units)} {product.units === 1 ? "unidade" : "unidades"}
            </span>
            <span className="block text-xs text-muted-foreground tabular-nums">
              {formatCents(product.receivableCents)}
            </span>
          </span>
        </RowArrow>
      </Link>
    </li>
  );
}

/** The best sellers with their photo and how long their stock lasts at the period's pace. */
export function SupplierTopProducts({ products }: { products: readonly TopProduct[] }) {
  return (
    <BreakdownSection
      title="Mais vendidos"
      to="/fornecedor/painel/produtos"
      hint="Ver todos os seus produtos"
      wholeCardLinks={false}
    >
      {products.length === 0 ? (
        <EmptyRows>Nenhuma venda no período.</EmptyRows>
      ) : (
        <ol className="-my-2.5 divide-y" aria-label="Produtos mais vendidos no período">
          {products.map((product) => (
            <TopProductRow key={product.productId} product={product} />
          ))}
        </ol>
      )}
    </BreakdownSection>
  );
}
