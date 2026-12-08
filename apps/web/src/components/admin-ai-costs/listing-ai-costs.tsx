import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import { AdminPanel } from "@/components/admin-console";
import { PaginationBar } from "@/components/data/pagination-bar";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAiCost, totalAiCost } from "@/features/admin-ai-costs/listing-ai-cost-format";
import { costsPage } from "@/features/admin-ai-costs/costs-page";
import { AI_COSTS_ACCESS_QUERY_KEY } from "@/features/admin-ai-costs/ai-costs-queries";
import { getListingAiCosts } from "@/features/admin-ai-costs/listing-ai-costs.functions";
import { errorMessage } from "@/lib/errors";

const number = new Intl.NumberFormat("pt-BR");
const title = "Custos de IA por revendedor";
const rowHeaderClass = "sticky left-0 bg-card text-left font-medium";

type ResellerCost = Awaited<ReturnType<typeof getListingAiCosts>>[number];

function ResellerCostRow({ row }: { row: ResellerCost }) {
  const total = row.descriptionCostUsdNanos + row.imageCostUsdNanos;
  const hasMeasuredCost = row.measuredRequests > 0;
  const complete = row.unmeasuredRequests === 0;

  return (
    <TableRow>
      <th scope="row" className={`${rowHeaderClass} px-6 py-4`}>
        <span className="block min-w-28 max-w-56 wrap-break-word">{row.resellerName}</span>
      </th>
      <TableCell>{number.format(row.products)}</TableCell>
      <TableCell>{formatAiCost(row.descriptionCostUsdNanos, hasMeasuredCost)}</TableCell>
      <TableCell>{formatAiCost(row.imageCostUsdNanos, hasMeasuredCost)}</TableCell>
      <TableCell>
        {formatAiCost(total, hasMeasuredCost)}
        {complete ? null : (
          <span className="block text-xs text-muted-foreground">
            {number.format(row.unmeasuredRequests)} sem medição
          </span>
        )}
      </TableCell>
      <TableCell>{formatAiCost(total / row.products, hasMeasuredCost)}</TableCell>
    </TableRow>
  );
}

/** Everything the platform spent on AI in the period, above the per-reseller rows. */
function PlatformTotal({ rows }: { rows: readonly ResellerCost[] }) {
  const total = totalAiCost(rows);
  return (
    <p className="border-b border-border px-6 py-3 text-sm text-muted-foreground">
      Total de todos os revendedores:{" "}
      <strong className="font-semibold text-foreground tabular-nums">
        {formatAiCost(total.totalUsdNanos, total.measuredRequests > 0)}
      </strong>
    </p>
  );
}

function CostsError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const queryClient = useQueryClient();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <output>{errorMessage(error)}</output>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          // Past the 30 minutes the server refuses: checking access brings the password back.
          void queryClient.invalidateQueries({ queryKey: AI_COSTS_ACCESS_QUERY_KEY });
          onRetry();
        }}
      >
        Tentar de novo
      </Button>
    </div>
  );
}

/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- The overflow region needs keyboard scrolling. */
function CostsTable({ rows }: { rows: readonly ResellerCost[] }) {
  const [page, setPage] = useState(1);
  const current = costsPage(rows, page);
  return (
    <>
      <section
        aria-labelledby="listing-ai-costs-caption"
        tabIndex={0}
        className="relative overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <table className="w-full border-separate border-spacing-0 text-sm">
          <caption id="listing-ai-costs-caption" className="sr-only">
            {title}
          </caption>
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              <TableHead scope="col" className={rowHeaderClass}>
                Revendedor
              </TableHead>
              <TableHead scope="col">Produtos</TableHead>
              <TableHead scope="col">Descrições</TableHead>
              <TableHead scope="col">Fotos</TableHead>
              <TableHead scope="col">Total medido</TableHead>
              <TableHead scope="col">Média medida por produto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {current.items.map((row) => (
              <ResellerCostRow key={row.tenantId} row={row} />
            ))}
          </TableBody>
        </table>
      </section>
      <div className="border-t border-border px-6 py-3">
        <PaginationBar
          page={current.page}
          totalPages={current.totalPages}
          total={current.total}
          onPageChange={setPage}
        />
      </div>
    </>
  );
}

export function ListingAiCosts() {
  const query = useQuery({
    queryKey: ["admin", "listing-ai-costs"],
    queryFn: () => getListingAiCosts(),
    refetchInterval: 60_000,
  });

  return (
    <AdminPanel
      title={title}
      description="Estimativa em dólar dos últimos 30 dias, com base no consumo informado pelos provedores."
      flush={Boolean(query.data?.length)}
    >
      {query.isPending ? <AdminRowsSkeleton label="Carregando custos" rows={3} /> : null}
      {query.isError ? (
        <CostsError error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data?.length === 0 ? <p>Nenhum consumo de IA registrado nesse período.</p> : null}
      {query.data?.length ? <PlatformTotal rows={query.data} /> : null}
      {query.data?.length ? <CostsTable rows={query.data} /> : null}
    </AdminPanel>
  );
}
/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */
