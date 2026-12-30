import { formatCents } from "@sellbridge/shared/money";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus, type AdminTone } from "@/components/admin-console";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { manualRefundQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { teamRefundAction, teamRefundLines } from "@/features/supplier-payments/team-refund-copy";
import { refundByTeamFn } from "@/features/supplier-payments/team-refund.functions";
import {
  parcelTeamRefundQueryOptions,
  TEAM_REFUND_KEY,
  teamRefundQueryOptions,
} from "@/features/supplier-payments/team-refund.queries";
import type {
  TeamRefundState,
  TeamRefundView,
} from "@/features/supplier-payments/team-refund.server";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";

const STATUS: Readonly<Record<TeamRefundState, { tone: AdminTone; label: string }>> = {
  late: { tone: "warning", label: "Esperando a equipe" },
  cancel_review: { tone: "info", label: "Esperando a Shopee" },
  refused: { tone: "danger", label: "Recusada pelo Asaas" },
  asked: { tone: "warning", label: "Devolução pedida" },
  refunded: { tone: "success", label: "Devolvido" },
};

function useRefundByTeam(shipmentPaymentId: string, onSettled: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => await refundByTeamFn({ data: { shipmentPaymentId } }),
    onSuccess: () => toast.success("Devolução registrada. O Asaas recebe o pedido em minutos."),
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
    // Also after a refusal: somebody else decided first, and the panel must show it.
    onSettled: async () => {
      onSettled();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: TEAM_REFUND_KEY }),
        queryClient.invalidateQueries({ queryKey: ["admin", "shipments"] }),
        queryClient.invalidateQueries(manualRefundQueryOptions(shipmentPaymentId)),
      ]);
    },
  });
}

function RefundButton({ refund, amount }: { refund: TeamRefundView; amount: string }) {
  const [asking, setAsking] = useState(false);
  const mutation = useRefundByTeam(refund.shipmentPaymentId, () => setAsking(false));
  const action = teamRefundAction(refund, amount);
  return (
    <>
      <Button className="w-full sm:w-fit" onClick={() => setAsking(true)}>
        {action.button}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={action.title}
        description={action.consequence}
        confirmLabel={action.button}
        pendingLabel="Registrando…"
        isPending={mutation.isPending}
        destructive
        onConfirm={() => mutation.mutate()}
      />
    </>
  );
}

function RefundPanel({ refund }: { refund: TeamRefundView }) {
  const amount = formatCents(refund.amountCents);
  const day =
    refund.since === null ? "data não informada" : formatAbsoluteTime(new Date(refund.since));
  return (
    <AdminPanel
      title={`Devolução de ${amount} ao revendedor`}
      actions={<AdminStatus {...STATUS[refund.state]} />}
    >
      <div className="grid gap-3">
        {teamRefundLines(refund, { amount, day }).map((line) => (
          <p key={line} className="text-sm">
            {line}
          </p>
        ))}
        {refund.actionable && refund.canRefund ? (
          <RefundButton refund={refund} amount={amount} />
        ) : null}
        {refund.actionable && !refund.canRefund ? (
          <p className="text-sm text-muted-foreground">Só administradores devolvem o dinheiro.</p>
        ) : null}
      </div>
    </AdminPanel>
  );
}

/** The refund of the payment a problem is about, with the team's button while it waits. */
export function ProblemTeamRefund({ shipmentPaymentId }: { shipmentPaymentId: string }) {
  const query = useQuery(teamRefundQueryOptions(shipmentPaymentId));
  if (query.isPending) {
    return <Skeleton className="h-40 rounded-2xl" />;
  }
  if (query.isError) {
    return (
      <AdminPanel title="Devolução ao revendedor">
        <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
      </AdminPanel>
    );
  }
  if (query.data === null) {
    return (
      <AdminPanel title="Devolução ao revendedor">
        <p className="text-sm">
          Não há mais nada a devolver: o envio saiu ou o prazo mudou. Pode marcar o problema como
          resolvido, logo abaixo.
        </p>
      </AdminPanel>
    );
  }
  return <RefundPanel refund={query.data} />;
}

/** The same panel beside a parcel in Admin › Envios; nothing when no refund is at stake. */
export function ParcelTeamRefund({ shipmentId }: { shipmentId: string }) {
  const query = useQuery(parcelTeamRefundQueryOptions(shipmentId));
  if (query.isError) {
    return (
      <AdminPanel title="Devolução ao revendedor">
        <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
      </AdminPanel>
    );
  }
  return query.data == null ? null : <RefundPanel refund={query.data} />;
}
