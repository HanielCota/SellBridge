import type {
  OrderFinancialRow,
  SalesSummary,
  TopProduct,
} from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import type { ReactNode } from "react";
import { ProductVisual } from "@/components/catalog/product-visual";
import { OrderStatusBadge } from "@/components/reports/order-status-badge";
import { isVoidOrder, ProfitAmount } from "./order-parts";

const LATEST_ORDERS = 5;

const countFormatter = new Intl.NumberFormat("pt-BR");
const orderTimeFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

function plural(count: number, one: string, many: string): string {
  return `${countFormatter.format(count)} ${count === 1 ? one : many}`;
}

/** A card that previews another tab: its title, a few rows, a one-line footnote and the way there. */
function PreviewCard({
  title,
  id,
  link,
  footnote,
  children,
}: {
  title: string;
  id: string;
  link: ReactNode;
  footnote: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="surface-card flex min-w-0 flex-col gap-3 rounded-3xl bg-card p-5"
    >
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 id={id} className="text-subhead font-semibold">
          {title}
        </h2>
        {link}
      </div>
      <div className="flex-1">{children}</div>
      <p className="border-t border-border pt-3 text-footnote text-muted-foreground">{footnote}</p>
    </section>
  );
}

function Thumb({
  imageUrl,
  title,
  categoryName,
  soldOut = false,
}: {
  imageUrl: string | null;
  title: string;
  categoryName: string | null;
  soldOut?: boolean;
}) {
  return (
    <span className="size-10 shrink-0 overflow-hidden rounded-xl">
      <ProductVisual
        imageUrl={imageUrl}
        title={title}
        categoryName={categoryName}
        soldOut={soldOut}
        compact
        className="size-full"
      />
    </span>
  );
}

function EmptyLine({ children }: { children: string }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function ReportFootnote({ summary }: { summary: SalesSummary }) {
  const parts = [plural(summary.cancelledOrders, "cancelado", "cancelados")];
  if (summary.returnCents > 0) {
    parts.push(`${formatCents(summary.returnCents)} devolvidos`);
  }
  return <>{parts.join(" · ")} no período</>;
}

/** The sales report in brief: the best sellers of the period and what was undone. */
export function ReportPreview({
  products,
  summary,
  link,
}: {
  products: readonly TopProduct[];
  summary: SalesSummary;
  link: ReactNode;
}) {
  return (
    <PreviewCard
      title="Mais vendidos"
      id="summary-top-products"
      link={link}
      footnote={<ReportFootnote summary={summary} />}
    >
      {products.length === 0 ? (
        <EmptyLine>Nenhuma venda no período.</EmptyLine>
      ) : (
        <ol className="divide-y divide-border">
          {products.map((product, index) => (
            <li key={product.title} className="flex items-center gap-3 py-2.5">
              <span className="w-4 shrink-0 text-footnote font-semibold text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <Thumb
                imageUrl={product.imageUrl}
                title={product.title}
                categoryName={product.categoryName}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{product.title}</span>
                <span className="block text-footnote text-muted-foreground tabular-nums">
                  {plural(product.units, "unidade", "unidades")}
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {formatCents(product.revenueCents)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </PreviewCard>
  );
}

function StatementFootnote({ summary }: { summary: SalesSummary }) {
  if (summary.unpaidOrders === 0) {
    return <>Nenhum pedido aguardando pagamento</>;
  }
  return (
    <>
      {plural(summary.unpaidOrders, "pedido aguardando", "pedidos aguardando")} pagamento ·{" "}
      <span className="tabular-nums">{formatCents(summary.unpaidTotalCents)}</span>
    </>
  );
}

function OrderLine({ row }: { row: OrderFinancialRow }) {
  const title = row.product?.title ?? row.items;
  const isVoid = isVoidOrder(row);
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Thumb
        imageUrl={row.product?.imageUrl ?? null}
        title={title}
        categoryName={row.product?.categoryName ?? null}
        soldOut={isVoid}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-footnote text-muted-foreground tabular-nums">
          {orderTimeFormatter.format(row.orderedAt)}
          {isVoid ? <OrderStatusBadge status={row.status} /> : null}
        </span>
      </span>
      <ProfitAmount cents={row.profitCents} plus className="shrink-0 text-sm" />
    </li>
  );
}

/** The statement in brief: the latest orders with what each left, and what still awaits payment. */
export function StatementPreview({
  rows,
  summary,
  link,
}: {
  rows: readonly OrderFinancialRow[];
  summary: SalesSummary;
  link: ReactNode;
}) {
  const latest = rows.slice(0, LATEST_ORDERS);
  return (
    <PreviewCard
      title="Últimos pedidos"
      id="summary-latest-orders"
      link={link}
      footnote={<StatementFootnote summary={summary} />}
    >
      {latest.length === 0 ? (
        <EmptyLine>Nenhum pedido no período.</EmptyLine>
      ) : (
        <ul className="divide-y divide-border">
          {latest.map((row) => (
            <OrderLine key={row.id} row={row} />
          ))}
        </ul>
      )}
    </PreviewCard>
  );
}
