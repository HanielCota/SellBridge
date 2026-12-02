import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FloatingTextField } from "@/components/form/floating-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { saveOwnAsaasWalletFn } from "@/features/supplier-payments/asaas.functions";
import { asaasReceivingQueryOptions } from "@/features/supplier-payments/asaas.queries";
import {
  WALLET_ID_WHERE,
  walletIdFormatProblem,
} from "@/features/supplier-payments/own-asaas-account";
import { errorMessage } from "@/lib/errors";
import { AsaasCardShell as Shell } from "./asaas-card-shell";
import type { AsaasReceivingView } from "./asaas-receiving-card";
import type { ButtonEmphasis } from "./receiving-emphasis";
import { PaymentPill } from "./supplier-payment-badge";

const OWN_ACCOUNT_TITLE = "Receber na sua conta do Asaas";

function useSaveWallet(supplierId: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (walletId: string) =>
      saveOwnAsaasWalletFn({ data: { supplierId, walletId } }),
    onSuccess: async () => {
      toast.success("Wallet ID salvo. Nossa equipe confere com o Asaas e libera.");
      await queryClient.invalidateQueries({
        queryKey: asaasReceivingQueryOptions(supplierId).queryKey,
      });
      onSaved();
    },
  });
}

/** One field: the wallet id of the account the supplier already has at Asaas. */
function OwnWalletDialog(props: {
  supplierId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveWallet(props.supplierId, () => props.onOpenChange(false));
  const submit = () => {
    const found = walletIdFormatProblem(typed);
    setProblem(found);
    if (found === null) {
      save.mutate(typed);
    }
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receber na conta que você já tem no Asaas</DialogTitle>
          <DialogDescription>{WALLET_ID_WHERE}</DialogDescription>
        </DialogHeader>
        <FloatingTextField
          id="own-asaas-wallet"
          label="Wallet ID"
          hint="Exemplo: 0b0e5f0c-1a2b-4c3d-8e4f-5a6b7c8d9e0f"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          errors={problem === null ? [] : [problem]}
          onValueChange={(value) => {
            setTyped(value);
            setProblem(null);
          }}
          onBlur={() => setProblem(typed.trim() === "" ? null : walletIdFormatProblem(typed))}
        />
        <p className="text-sm text-muted-foreground">
          O dinheiro cai direto nessa conta quando o revendedor paga, sem ficar guardado até a
          entrega. Nossa equipe confere a carteira com o Asaas antes do primeiro pedido.
        </p>
        {save.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(save.error)}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            Voltar
          </Button>
          <Button disabled={save.isPending} onClick={submit}>
            {save.isPending ? "Salvando…" : "Salvar Wallet ID"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the wallet form; quiet next to the main way of receiving, unless told otherwise. */
export function OwnWalletButton(props: {
  supplierId: string;
  label: string;
  emphasis: ButtonEmphasis;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="sm:w-fit" variant={props.emphasis} onClick={() => setOpen(true)}>
        {props.label}
      </Button>
      <OwnWalletDialog supplierId={props.supplierId} open={open} onOpenChange={setOpen} />
    </>
  );
}

function WalletLine({ walletId }: { walletId: string | null }) {
  if (walletId === null) {
    return null;
  }
  return (
    <p className="grid gap-0.5 text-sm">
      <span className="text-muted-foreground">Wallet ID informado</span>
      <span className="font-mono break-all">{walletId}</span>
    </p>
  );
}

function OwnAccountHowItWorks({ fee }: { fee: string }) {
  return (
    <ol className="grid list-decimal gap-1 pl-5 text-sm text-muted-foreground">
      <li>
        O revendedor paga e o dinheiro cai direto na sua conta do Asaas, já sem os {fee} do
        SellBridge e a tarifa do Asaas.
      </li>
      <li>O dinheiro não fica guardado até a entrega.</li>
      <li>
        Se o pedido for cancelado ou devolvido, o valor volta ao revendedor e sai do seu saldo no
        Asaas.
      </li>
    </ol>
  );
}

function ApprovedOwnAccount({ fee, walletId }: { fee: string; walletId: string | null }) {
  return (
    <Shell
      title={OWN_ACCOUNT_TITLE}
      badge={<PaymentPill tone="success">✓ Aprovada · sua conta do Asaas</PaymentPill>}
    >
      <OwnAccountHowItWorks fee={fee} />
      <WalletLine walletId={walletId} />
      <a
        href="https://www.asaas.com/login"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-11 w-fit items-center text-sm text-foreground underline underline-offset-4"
      >
        Ver meu saldo no Asaas
      </a>
    </Shell>
  );
}

/**
 * Recebimentos for a supplier receiving in the Asaas account its CNPJ already had: the wallet
 * waiting for the team, refused, or approved.
 */
export function OwnAsaasAccountCard(props: {
  supplierId: string;
  view: NonNullable<AsaasReceivingView["asaas"]>;
  fee: string;
  emphasis: ButtonEmphasis;
}) {
  const { view } = props;
  if (view.reviewStatus === "rejected") {
    return (
      <Shell
        title={OWN_ACCOUNT_TITLE}
        badge={<PaymentPill tone="danger">Wallet ID recusado</PaymentPill>}
      >
        <p className="text-sm">
          Nossa equipe não conseguiu confirmar essa carteira no Asaas. {WALLET_ID_WHERE}
        </p>
        <WalletLine walletId={view.ownWalletId} />
        <OwnWalletButton
          supplierId={props.supplierId}
          label="Informar outro Wallet ID"
          emphasis={props.emphasis}
        />
      </Shell>
    );
  }
  if (view.reviewStatus !== "approved") {
    return (
      <Shell
        title={OWN_ACCOUNT_TITLE}
        badge={<PaymentPill tone="warning">Em conferência · você ainda não recebe</PaymentPill>}
      >
        <p className="text-sm">
          Nossa equipe está conferindo com o Asaas a carteira que você informou. Quando ela for
          aprovada, esta tela mostra "Aprovada" e os pedidos novos já pagam nela.
        </p>
        <WalletLine walletId={view.ownWalletId} />
        <OwnWalletButton
          supplierId={props.supplierId}
          label="Corrigir o Wallet ID"
          emphasis="outline"
        />
      </Shell>
    );
  }
  return <ApprovedOwnAccount fee={props.fee} walletId={view.ownWalletId} />;
}
