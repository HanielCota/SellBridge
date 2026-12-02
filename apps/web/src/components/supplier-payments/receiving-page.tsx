import { BillIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { asaasReceivingQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { formatFeePercent } from "@/features/supplier-payments/fee-percent";
import { paymentAccountQueryOptions } from "@/features/supplier-payments/supplier-payments.queries";
import { errorMessage } from "@/lib/errors";
import { PanelNotice } from "@/components/supplier-panel/panel-notice";
import { AsaasReceivingCard } from "./asaas-receiving-card";

/** The account card in its own shape while it loads: mark, title, steps, example and button. */
function ReceivingSkeleton() {
  return (
    <output
      aria-label="Carregando recebimentos"
      className="surface-card grid max-w-3xl gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="flex items-center gap-3">
        <Skeleton className="size-11 rounded-full" />
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-6 w-48 rounded-md" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Skeleton className="h-24 rounded-2xl" />
      <div className="flex items-center gap-3">
        <Skeleton className="h-11 w-56 rounded-xl" />
        <Skeleton className="h-4 w-28" />
      </div>
    </output>
  );
}

/**
 * The only way the supplier is paid: the Asaas account that receives the resellers' payments.
 * Mercado Pago is hidden since 18/11/2026 (see `mercado-pago-account-card.tsx`).
 */
export function ReceivingPage({ supplierId }: { supplierId: string }) {
  const feeQuery = useQuery(paymentAccountQueryOptions(supplierId));
  const asaasQuery = useQuery(asaasReceivingQueryOptions(supplierId));
  const failed = [feeQuery, asaasQuery].find((query) => query.isError) ?? null;
  return (
    <div className="space-y-8">
      <PageHeader
        title="Recebimentos"
        description="Os revendedores pagam você numa conta sua no Asaas."
        actions={
          <Button asChild variant="outline">
            <Link to="/fornecedor/painel/extrato">
              <Icon icon={BillIcon} aria-hidden="true" />
              Ver o extrato dos pedidos pagos
            </Link>
          </Button>
        }
      />
      <PanelNotice />
      {asaasQuery.data?.accountRequired === true && !asaasQuery.data.asaasUsable ? (
        <p className="motion-rise max-w-3xl rounded-2xl bg-amber-500/10 p-3 text-sm font-medium text-amber-900 dark:text-amber-200">
          Até sua conta ser aprovada, seus produtos ficam fora do catálogo e os pedidos novos
          esperam.
        </p>
      ) : null}
      {failed === null ? null : (
        <ErrorState message={errorMessage(failed.error)} onRetry={() => void failed.refetch()} />
      )}
      {failed === null && (feeQuery.data === undefined || asaasQuery.data === undefined) ? (
        <ReceivingSkeleton />
      ) : null}
      {feeQuery.data === undefined || asaasQuery.data === undefined ? null : (
        <div className="motion-rise">
          <AsaasReceivingCard
            supplierId={supplierId}
            view={asaasQuery.data}
            fee={formatFeePercent(feeQuery.data.feeBasisPoints)}
            emphasis="default"
          />
        </div>
      )}
    </div>
  );
}
