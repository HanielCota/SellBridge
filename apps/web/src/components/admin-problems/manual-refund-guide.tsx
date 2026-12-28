import { ChatRoundDotsIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AdminFacts, AdminPanel, AdminStatus, type AdminFact } from "@/components/admin-console";
import { CopyButton } from "@/components/integrations/copy-button";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { getManualRefundFn } from "@/features/supplier-payments/asaas.functions";
import { manualRefundQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { manualRefundExplanation } from "@/features/supplier-payments/manual-refund-copy";
import { errorMessage } from "@/lib/errors";

type ManualRefund = Awaited<ReturnType<typeof getManualRefundFn>>;

function ChargeFact({ chargeId }: { chargeId: string | null }) {
  if (chargeId === null) {
    return <span className="font-normal text-muted-foreground">Sem código registrado</span>;
  }
  return (
    <CopyButton value={chargeId} label="Copiar o código da cobrança">
      {chargeId}
    </CopyButton>
  );
}

function refundFacts(refund: ManualRefund): AdminFact[] {
  return [
    { key: "amount", label: "Valor a devolver", value: formatCents(refund.amountCents) },
    {
      key: "to",
      label: "Para quem",
      value: `${refund.resellerName} (revendedor), pedido ${refund.orderNumber}`,
    },
    {
      key: "from",
      label: "De onde sai",
      value: `Conta Asaas do fornecedor ${refund.supplierName}`,
    },
    {
      key: "deadline",
      label: refund.deadline.passed ? "Prazo acabou em" : "Devolver até",
      value: refund.lastDay,
    },
    {
      key: "fee",
      label: "Taxa do SellBridge que saiu da conta",
      value: formatCents(refund.platformFeeCents),
    },
    {
      key: "charge",
      label: "Código da cobrança no Asaas",
      value: <ChargeFact chargeId={refund.chargeId} />,
    },
  ];
}

/** The reseller's ticket about the order, where the team says the money is on its way back. */
function ResellerTicket({ refund }: { refund: ManualRefund }) {
  if (refund.ticketId === null) {
    return (
      <p className="text-sm text-muted-foreground">
        O revendedor ainda não abriu chamado sobre este pedido. A tela do pedido dele já mostra o
        botão para pedir a devolução.
      </p>
    );
  }
  return (
    <Button asChild variant="outline" className="w-fit">
      <Link to="/admin/chamados/$ticketId" params={{ ticketId: refund.ticketId }}>
        <Icon icon={ChatRoundDotsIcon} aria-hidden="true" />
        Abrir o chamado do revendedor
      </Link>
    </Button>
  );
}

function RefundSteps({ refund }: { refund: ManualRefund }) {
  const amount = formatCents(refund.amountCents);
  const fee = formatCents(refund.platformFeeCents);
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
      <li>
        No Asaas do SellBridge, abra <strong>Parceiros &gt; Subcontas</strong> e ache a conta do
        fornecedor {refund.supplierName}.
      </li>
      {refund.paidByPix ? (
        <li>
          Deixe {amount} livres nessa conta: libere o valor guardado desta cobrança e transfira do
          SellBridge o que faltar (a taxa de {fee} e a tarifa do Pix cobrada pelo Asaas).
        </li>
      ) : null}
      <li>
        Na conta do fornecedor, abra <strong>Cobranças &gt; Todas</strong>, ache a cobrança pelo
        código acima e clique em <strong>Solicitar estorno</strong>, <strong>Avançar</strong> e{" "}
        <strong>Solicitar estorno</strong> de novo. Quem entra nessa conta é o fornecedor: peça a
        ele, ou ao gerente da conta no Asaas.
      </li>
      <li>
        Avise o revendedor no chamado. Quando o Asaas confirmar, o pagamento aparece como devolvido
        no pedido sozinho; aí marque este problema como resolvido, no botão logo abaixo.
      </li>
    </ol>
  );
}

/** Once Asaas released the money, the steps to free it in the supplier's account no longer apply. */
function PendingRefund({ refund }: { refund: ManualRefund }) {
  const { deadline } = refund;
  return (
    <>
      <p className="text-sm">{manualRefundExplanation(refund.paidByPix)}</p>
      <p className="text-sm font-medium">{deadline.text}</p>
      <AdminFacts facts={refundFacts(refund)} columns={2} />
      <ResellerTicket refund={refund} />
      {deadline.passed ? null : (
        <>
          <h3 className="text-subhead font-semibold">Passo a passo</h3>
          <RefundSteps refund={refund} />
        </>
      )}
    </>
  );
}

/**
 * For a refund Asaas refused (most often a Pix whose fee and split left the supplier's account): the team
 * gives the money back by hand, so the problem says how much, to whom, from which account, until
 * when and the steps at Asaas.
 */
export function ManualRefundGuide({ shipmentPaymentId }: { shipmentPaymentId: string }) {
  const query = useQuery(manualRefundQueryOptions(shipmentPaymentId));
  if (query.isPending) {
    return <Skeleton className="h-64 rounded-2xl" />;
  }
  if (query.isError) {
    return (
      <AdminPanel title="Devolução manual">
        <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
      </AdminPanel>
    );
  }
  const refund = query.data;
  if (refund.askedAgain) {
    return null;
  }
  const status = refund.refunded ? (
    <AdminStatus tone="success" label="Devolvido" />
  ) : (
    <AdminStatus tone={refund.deadline.passed ? "danger" : "warning"} label="A devolver" />
  );
  return (
    <AdminPanel title={`Devolução manual de ${formatCents(refund.amountCents)}`} actions={status}>
      <div className="grid gap-4">
        {refund.refunded ? (
          <p className="text-sm">
            Este pagamento já foi devolvido ao revendedor. Pode marcar o problema como resolvido,
            logo abaixo.
          </p>
        ) : (
          <PendingRefund refund={refund} />
        )}
      </div>
    </AdminPanel>
  );
}
