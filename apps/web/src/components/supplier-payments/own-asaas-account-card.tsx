import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FloatingTextField } from "@/components/form/floating-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { connectOwnAsaasAccountFn } from "@/features/supplier-payments/asaas.functions";
import { asaasReceivingQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { CONNECT_OWN_ACCOUNT_LABEL } from "@/features/supplier-payments/own-asaas-account";
import { errorMessage } from "@/lib/errors";
import type { AsaasReceivingView } from "./asaas-receiving-card";
import type { ButtonEmphasis } from "./receiving-emphasis";
import { PaymentPill } from "./supplier-payment-badge";

/** The same frame as the subaccount card on Recebimentos, titled for the supplier's own account. */
function Shell({ badge, children }: { badge: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-labelledby="own-asaas-card-title"
      className="surface-card grid max-w-3xl gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 flex-none place-items-center rounded-2xl bg-emerald-100 text-sm font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
        >
          AS
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 id="own-asaas-card-title" className="section-title">
            Receber na sua conta do Asaas
          </h2>
          {badge}
        </div>
      </div>
      {children}
    </section>
  );
}

function useConnect(supplierId: string, onConnected: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (apiKey: string) =>
      connectOwnAsaasAccountFn({ data: { supplierId, apiKey } }),
    onSuccess: async ({ holderName }) => {
      toast.success(
        holderName === null
          ? "Conta do Asaas conectada."
          : `Conta do Asaas de ${holderName} conectada.`,
      );
      await queryClient.invalidateQueries({
        queryKey: asaasReceivingQueryOptions(supplierId).queryKey,
      });
      onConnected();
    },
  });
}

/** What the supplier does in its Asaas account before pasting the key, once. */
function ConnectSteps() {
  return (
    <ol className="grid list-decimal gap-2 pl-5 text-sm">
      <li>Entre no site do Asaas pelo computador. Pelo aplicativo do celular não dá.</li>
      <li>
        Abra <strong>Integrações › Segurança</strong> e toque em <strong>Habilitar Split</strong>.
        Confirme com o código que chega por SMS.
      </li>
      <li>
        Abra <strong>Integrações › Chaves de API</strong>, toque em <strong>Gerar chave</strong>, dê
        o nome SellBridge e deixe <strong>desmarcada</strong> a opção de saque.
      </li>
      <li>Copie a chave e cole abaixo. O Asaas mostra a chave uma vez só.</li>
    </ol>
  );
}

function ConnectDialog(props: {
  supplierId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const connect = useConnect(props.supplierId, () => {
    setTyped("");
    props.onOpenChange(false);
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Conectar a conta que você já tem no Asaas</DialogTitle>
          <DialogDescription>
            Leva uns 5 minutos, uma vez só. Depois, os revendedores pagam direto nessa conta.
          </DialogDescription>
        </DialogHeader>
        <ConnectSteps />
        <FloatingTextField
          id="own-asaas-key"
          label="Chave de API do Asaas"
          hint="Começa com $aact_"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          errors={connect.isError ? [errorMessage(connect.error)] : []}
          onValueChange={(value) => {
            setTyped(value);
            connect.reset();
          }}
        />
        <p className="text-sm text-muted-foreground">
          Sem a opção de saque, o SellBridge não consegue tirar dinheiro da sua conta: só cria as
          cobranças dos seus pedidos.
        </p>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            Voltar
          </Button>
          <Button disabled={connect.isPending} onClick={() => connect.mutate(typed)}>
            {connect.isPending ? "Conferindo com o Asaas…" : "Conectar conta"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the connection; quiet next to the main way of receiving, unless told otherwise. */
export function OwnAccountButton(props: {
  supplierId: string;
  label?: string;
  emphasis?: ButtonEmphasis;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className={props.className ?? "sm:w-fit"}
        variant={props.emphasis ?? "outline"}
        onClick={() => setOpen(true)}
      >
        {props.label ?? CONNECT_OWN_ACCOUNT_LABEL}
      </Button>
      <ConnectDialog supplierId={props.supplierId} open={open} onOpenChange={setOpen} />
    </>
  );
}

function PathTile(props: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border p-4">
      <div className="grid gap-1">
        <p className="text-sm font-semibold">{props.title}</p>
        <p className="text-sm text-muted-foreground">{props.text}</p>
      </div>
      <div className="mt-auto">{props.children}</div>
    </div>
  );
}

/**
 * The two ways to start receiving, side by side and equally prominent: a new account opened by
 * SellBridge (money held until the delivery) or the Asaas account the supplier already has.
 */
export function ReceivingPaths(props: {
  supplierId: string;
  emphasis: ButtonEmphasis;
  onOpenNewAccount: () => void;
}) {
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">Como você quer receber?</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <PathTile
          title="Ainda não tenho conta no Asaas"
          text="Abra uma conta nova pelo SellBridge, em uns 3 minutos. O dinheiro fica guardado até a entrega."
        >
          <Button className="w-full" variant={props.emphasis} onClick={props.onOpenNewAccount}>
            Abrir minha conta no Asaas
          </Button>
        </PathTile>
        <PathTile
          title="Já tenho conta no Asaas"
          text="Conecte a conta que você já usa, em uns 5 minutos. O dinheiro cai na hora, sem ficar guardado."
        >
          <OwnAccountButton
            supplierId={props.supplierId}
            emphasis={props.emphasis}
            className="w-full"
          />
        </PathTile>
      </div>
    </div>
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

function ConnectedOwnAccount({ supplierId, fee }: { supplierId: string; fee: string }) {
  return (
    <Shell badge={<PaymentPill tone="success">✓ Conectada · sua conta do Asaas</PaymentPill>}>
      <OwnAccountHowItWorks fee={fee} />
      <div className="flex flex-wrap items-center gap-3">
        <a
          href="https://www.asaas.com/login"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 w-fit items-center text-sm text-foreground underline underline-offset-4"
        >
          Ver meu saldo no Asaas
        </a>
        <OwnAccountButton supplierId={supplierId} label="Trocar a chave" emphasis="outline" />
      </div>
    </Shell>
  );
}

/**
 * Recebimentos for a supplier receiving in the Asaas account its CNPJ already had: connected, or
 * waiting for a new key after Asaas stopped taking the one it gave.
 */
export function OwnAsaasAccountCard(props: {
  supplierId: string;
  view: NonNullable<AsaasReceivingView["asaas"]>;
  fee: string;
}) {
  if (props.view.status === "connected") {
    return <ConnectedOwnAccount supplierId={props.supplierId} fee={props.fee} />;
  }
  return (
    <Shell badge={<PaymentPill tone="danger">Reconecte sua conta do Asaas</PaymentPill>}>
      <p className="text-sm">
        O Asaas parou de aceitar a chave que você colou: ela pode ter sido apagada, ou desativada
        depois de 3 meses sem uso. Enquanto isso, os revendedores não conseguem pagar os seus
        pedidos. Gere uma chave nova no Asaas e cole aqui.
      </p>
      <OwnAccountButton
        supplierId={props.supplierId}
        label="Colar uma chave nova"
        emphasis="default"
      />
    </Shell>
  );
}
