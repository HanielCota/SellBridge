import { FEE_CHANNEL_NAMES } from "@sellbridge/shared/channel-fees";
import { useQuery } from "@tanstack/react-query";
import { AdminPanel } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getListingAiCosts } from "@/features/admin-settings/listing-ai-costs.functions";

const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
});
const number = new Intl.NumberFormat("pt-BR");
const title = "Custos de IA por loja";
const rowHeaderClass = "sticky left-0 bg-card text-left font-medium";

type StoreCost = Awaited<ReturnType<typeof getListingAiCosts>>[number];

function formatCost(nanos: number, hasMeasuredCost: boolean) {
  if (!hasMeasuredCost) {
    return "—";
  }

  const dollars = nanos / 1_000_000_000;
  return dollars > 0 && dollars < 0.0001 ? `< ${usd.format(0.0001)}` : usd.format(dollars);
}

function StoreCostRow({ row }: { row: StoreCost }) {
  const total = row.descriptionCostUsdNanos + row.imageCostUsdNanos;
  const hasMeasuredCost = row.measuredRequests > 0;
  const complete = row.unmeasuredRequests === 0;

  return (
    <TableRow>
      <th scope="row" className={`${rowHeaderClass} px-6 py-4`}>
        <span className="block min-w-28 max-w-56 wrap-break-word">{row.storeName}</span>
        <span className="block text-xs font-normal text-muted-foreground">
          {row.marketplace === "mock" ? "Simulação" : FEE_CHANNEL_NAMES[row.marketplace]}
        </span>
      </th>
      <TableCell>{number.format(row.publications)}</TableCell>
      <TableCell>{formatCost(row.descriptionCostUsdNanos, hasMeasuredCost)}</TableCell>
      <TableCell>{formatCost(row.imageCostUsdNanos, hasMeasuredCost)}</TableCell>
      <TableCell>
        {formatCost(total, hasMeasuredCost)}
        {complete ? null : (
          <span className="block text-xs text-muted-foreground">
            {number.format(row.unmeasuredRequests)} sem medição
          </span>
        )}
      </TableCell>
      <TableCell>{formatCost(total / row.publications, hasMeasuredCost)}</TableCell>
    </TableRow>
  );
}

/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- The overflow region needs keyboard scrolling. */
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
      {query.isPending ? <output className="block">Carregando custos…</output> : null}
      {query.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <output>Não foi possível atualizar os custos de IA.</output>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {query.data?.length === 0 ? <p>Nenhum consumo de IA registrado nesse período.</p> : null}
      {query.data?.length ? (
        <section
          aria-labelledby="listing-ai-costs-caption"
          tabIndex={0}
          className="relative max-h-[32rem] overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <table className="w-full border-separate border-spacing-0 text-sm">
            <caption id="listing-ai-costs-caption" className="sr-only">
              {title}
            </caption>
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow>
                <TableHead scope="col" className={rowHeaderClass}>
                  Loja
                </TableHead>
                <TableHead scope="col">Anúncios</TableHead>
                <TableHead scope="col">Descrições</TableHead>
                <TableHead scope="col">Imagens</TableHead>
                <TableHead scope="col">Total medido</TableHead>
                <TableHead scope="col">Média medida por anúncio</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.map((row) => (
                <StoreCostRow key={row.storeId} row={row} />
              ))}
            </TableBody>
          </table>
        </section>
      ) : null}
    </AdminPanel>
  );
}
/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */
