import type { SupplierReceivables } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import type { SupplierOrderTab } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { supplierReceivablesQueryOptions } from "@/features/supplier-panel/statement/supplier-statement.queries";
import { errorMessage } from "@/lib/errors";

/** One link per place the unpaid parcels are, since the orders page keeps each in its own tab. */
function receivableLinks(receivables: SupplierReceivables) {
  const { withSupplier, shipped, delivered } = receivables;
  const links: { tab: SupplierOrderTab; parcels: number; label: string }[] = [
    { tab: "todo", parcels: withSupplier, label: `Ver ${withSupplier} para enviar` },
    { tab: "shipped", parcels: shipped, label: `Ver ${shipped} a caminho` },
    {
      tab: "closed",
      parcels: delivered,
      label: `Ver ${delivered} ${delivered === 1 ? "entregue" : "entregues"}`,
    },
  ];
  return links.filter(({ parcels }) => parcels > 0);
}

/**
 * What resellers still owe, whatever the period: parcels on their way or delivered and not paid.
 * Hidden while nobody owes anything.
 */
export function StatementReceivables({ supplierId }: { supplierId: string }) {
  const query = useQuery(supplierReceivablesQueryOptions(supplierId));
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data === undefined || query.data.parcels === 0) {
    return null;
  }
  const { parcels, amountCents, canReceive } = query.data;
  return (
    <section
      aria-labelledby="statement-receivables-title"
      className="motion-rise surface-card flex flex-col gap-4 rounded-3xl bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div className="space-y-1">
        <h2 id="statement-receivables-title" className="text-sm text-muted-foreground">
          Ainda falta receber · {parcels === 1 ? "1 pedido" : `${parcels} pedidos`}
        </h2>
        <p className="text-2xl font-semibold tracking-tight tabular-nums">
          {formatCents(amountCents)}
        </p>
        <p className="max-w-prose text-sm text-muted-foreground">
          {canReceive
            ? "É o valor dos produtos, antes dos 4% do SellBridge. O revendedor vê o botão de pagar no pedido e recebe lembretes."
            : "Os revendedores só conseguem pagar por aqui depois que sua conta para receber for aprovada."}
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:items-end">
        {canReceive ? null : (
          <Button asChild>
            <Link to="/fornecedor/painel/recebimentos">Ir para Recebimentos</Link>
          </Button>
        )}
        {receivableLinks(query.data).map(({ tab, label }) => (
          <Button key={tab} asChild variant="outline">
            <Link to="/fornecedor/painel/pedidos" search={{ tab, payment: "unpaid" }}>
              {label}
            </Link>
          </Button>
        ))}
      </div>
    </section>
  );
}
