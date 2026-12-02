import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { AdminPanel } from "@/components/admin-console";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { CheckIcon, CloseIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { decideOwnAsaasWalletFn } from "@/features/supplier-payments/asaas.functions";
import {
  ownAsaasWalletReviewKey,
  ownAsaasWalletReviewQueryOptions,
} from "@/features/supplier-payments/asaas.queries";
import { errorMessage } from "@/lib/errors";

type WalletAnswer = "approve" | "refuse";

const STATUS_BADGES: Readonly<
  Record<string, { label: string; variant: "default" | "secondary" | "destructive" }>
> = {
  approved: { label: "Carteira aprovada", variant: "default" },
  rejected: { label: "Carteira recusada", variant: "destructive" },
};
const WAITING_BADGE = { label: "Esperando a equipe conferir", variant: "secondary" } as const;

const DIALOGS: Readonly<
  Record<WalletAnswer, { title: string; description: string; confirm: string; pending: string }>
> = {
  approve: {
    title: "Aprovar a carteira do Asaas?",
    description:
      "Os próximos pagamentos dos revendedores vão direto para esta carteira, já descontados os 4% do SellBridge, sem ficar guardados até a entrega. Aprove só depois de o Asaas confirmar que ela é deste CNPJ e está na lista de carteiras autorizadas.",
    confirm: "Aprovar carteira",
    pending: "Aprovando…",
  },
  refuse: {
    title: "Recusar a carteira do Asaas?",
    description:
      "O fornecedor continua sem receber pelo SellBridge até informar outra carteira, que volta para a sua conferência.",
    confirm: "Recusar carteira",
    pending: "Recusando…",
  },
};

function useWalletDecision(onDecided: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: decideOwnAsaasWalletFn,
    onSuccess: async ({ approved }) => {
      toast.success(
        approved
          ? "Carteira aprovada: os próximos pagamentos vão para ela."
          : "Carteira recusada. O fornecedor vê isso em Recebimentos.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ownAsaasWalletReviewKey }),
        queryClient.invalidateQueries({ queryKey: ["admin-suppliers"] }),
      ]);
      onDecided();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** Approve or refuse the wallet, each asking first with what follows. */
function WalletDecision(props: {
  supplierId: string;
  walletId: string;
  reviewStatus: string | null;
}) {
  const [asking, setAsking] = useState<WalletAnswer | null>(null);
  const decision = useWalletDecision(() => setAsking(null));
  const dialog = asking === null ? null : DIALOGS[asking];
  return (
    <div className="flex flex-wrap gap-2">
      {props.reviewStatus === "approved" ? null : (
        <Button disabled={decision.isPending} onClick={() => setAsking("approve")}>
          <Icon icon={CheckIcon} aria-hidden="true" />
          Aprovar carteira
        </Button>
      )}
      {props.reviewStatus === "rejected" ? null : (
        <Button variant="outline" disabled={decision.isPending} onClick={() => setAsking("refuse")}>
          <Icon icon={CloseIcon} aria-hidden="true" />
          Recusar carteira
        </Button>
      )}
      {dialog === null ? null : (
        <ConfirmDialog
          open={asking !== null}
          onOpenChange={(open) => setAsking(open ? asking : null)}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirm}
          pendingLabel={dialog.pending}
          cancelLabel="Voltar"
          destructive={asking === "refuse"}
          isPending={decision.isPending}
          onConfirm={() =>
            decision.mutate({
              data: {
                supplierId: props.supplierId,
                walletId: props.walletId,
                approved: asking === "approve",
              },
            })
          }
        />
      )}
    </div>
  );
}

/**
 * On the supplier's record, when it receives through its own Asaas account: the wallet it gave
 * and the team's approval, which opens its charges.
 */
export function OwnAsaasWalletCard({ supplierId }: { supplierId: string }) {
  const query = useQuery(ownAsaasWalletReviewQueryOptions(supplierId));
  const wallet = query.data;
  if (wallet === undefined || wallet === null) {
    return null;
  }
  const badge = STATUS_BADGES[wallet.reviewStatus ?? ""] ?? WAITING_BADGE;
  return (
    <AdminPanel
      title="Conta própria no Asaas"
      description="O CNPJ deste fornecedor já tinha conta no Asaas. Ele recebe nela, por split, sem o dinheiro ficar guardado até a entrega."
    >
      <div className="grid gap-4">
        <Badge variant={badge.variant}>{badge.label}</Badge>
        <p className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Wallet ID que ele informou</span>
          <span className="font-mono break-all">{wallet.walletId}</span>
        </p>
        <WalletDecision
          supplierId={supplierId}
          walletId={wallet.walletId}
          reviewStatus={wallet.reviewStatus}
        />
      </div>
    </AdminPanel>
  );
}
