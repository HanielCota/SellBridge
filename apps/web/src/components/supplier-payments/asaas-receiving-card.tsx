import { ESCROW_RELEASE_DELAY_IN_DAYS } from "@sellbridge/shared/escrow-release";
import { formatCents } from "@sellbridge/shared/money";
import {
  ASAAS_CARD_FEE_BASIS_POINTS,
  ASAAS_CARD_FEE_FIXED_CENTS,
  supplierNetForOrder,
} from "@sellbridge/shared/supplier-net-amount";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { retryAsaasProtectionFn } from "@/features/supplier-payments/asaas.functions";
import { formatFeePercent } from "@/features/supplier-payments/fee-percent";
import { asaasReceivingQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";
import { AsaasAccountDialog } from "./asaas-account-dialog";
import { OwnAsaasAccountCard, ReceivingPaths } from "./own-asaas-account-card";
import type { ContractAccountRule } from "./asaas-account-fields";
import type { ButtonEmphasis } from "./receiving-emphasis";
import { PaymentPill } from "./supplier-payment-badge";

export type AsaasReceivingView = Awaited<
  ReturnType<typeof import("@/features/supplier-payments/asaas.functions").getAsaasReceivingFn>
>;

function Shell({ badge, children }: { badge: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-labelledby="asaas-card-title"
      className="surface-card grid max-w-3xl gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 flex-none place-items-center rounded-2xl bg-emerald-100 text-sm font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
        >
          AS
        </span>
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="asaas-card-title" className="section-title">
              Receber com proteção (Asaas)
            </h2>
            {badge}
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}

const EXAMPLE_ORDER_CENTS = 10_000;

/** "Num pedido de R$ 100,00…": the fees in reais, so "4%" and "tarifa" have a value. */
function FeeExample({ fee }: { fee: string }) {
  const pix = supplierNetForOrder(EXAMPLE_ORDER_CENTS, "PIX");
  const card = supplierNetForOrder(EXAMPLE_ORDER_CENTS, "CREDIT_CARD");
  return (
    <div className="grid gap-1 rounded-2xl bg-muted px-4 py-3 text-sm">
      <p>
        Num pedido de <strong>{formatCents(EXAMPLE_ORDER_CENTS)}</strong> pago no Pix, o SellBridge
        fica com {formatCents(pix.platformFeeCents)} ({fee}), o Asaas cobra{" "}
        {formatCents(pix.asaasFeeCents)} e você recebe{" "}
        <strong className="tabular-nums">{formatCents(pix.netCents)}</strong>.
      </p>
      <p className="text-muted-foreground">
        No cartão, a tarifa do Asaas é {formatCents(card.asaasFeeCents)} (
        {formatFeePercent(ASAAS_CARD_FEE_BASIS_POINTS)} + {formatCents(ASAAS_CARD_FEE_FIXED_CENTS)})
        e você recebe {formatCents(card.netCents)}. São as tarifas padrão do Asaas; o valor exato
        aparece no seu saldo do Asaas.
      </p>
    </div>
  );
}

function HowItWorks({ fee }: { fee: string }) {
  return (
    <>
      <ol className="motion-list grid list-decimal gap-1 pl-5 text-sm text-muted-foreground [--enter-delay:160ms]">
        <li>O revendedor paga e o dinheiro fica guardado no Asaas.</li>
        <li>
          {ESCROW_RELEASE_DELAY_IN_DAYS} dias depois da entrega confirmada, o dinheiro é liberado
          para você, já sem os {fee} do SellBridge e a tarifa do Asaas.
        </li>
        <li>
          Se o pedido for cancelado ou devolvido antes, o revendedor recebe o dinheiro de volta.
        </li>
      </ol>
      <FeeExample fee={fee} />
    </>
  );
}

function OpenCard(props: {
  supplierId: string;
  fee: string;
  emphasis: ButtonEmphasis;
  contractRule: ContractAccountRule | null;
  ownAccountsEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Shell badge={<PaymentPill tone="warning">Falta abrir · você ainda não recebe</PaymentPill>}>
      <HowItWorks fee={props.fee} />
      {props.ownAccountsEnabled ? (
        <ReceivingPaths
          supplierId={props.supplierId}
          emphasis={props.emphasis}
          onOpenNewAccount={() => setOpen(true)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant={props.emphasis} onClick={() => setOpen(true)}>
            Abrir minha conta no Asaas
          </Button>
          <span className="text-sm text-muted-foreground">Leva uns 3 minutos.</span>
        </div>
      )}
      <AsaasAccountDialog
        supplierId={props.supplierId}
        contractRule={props.contractRule}
        open={open}
        onOpenChange={setOpen}
      />
    </Shell>
  );
}

function RetryProtection({
  supplierId,
  emphasis,
}: {
  supplierId: string;
  emphasis: ButtonEmphasis;
}) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => retryAsaasProtectionFn({ data: { supplierId } }),
    onSuccess: async ({ protectedNow }) => {
      if (protectedNow) {
        toast.success("Proteção ligada. Falta só a aprovação do Asaas.");
      }
      if (!protectedNow) {
        toast.error("O Asaas ainda não ligou a proteção. Nossa equipe já foi avisada.");
      }
      await queryClient.invalidateQueries({
        queryKey: asaasReceivingQueryOptions(supplierId).queryKey,
      });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return (
    <Shell badge={<PaymentPill tone="danger">Proteção desligada</PaymentPill>}>
      <p className="text-sm">
        Sua conta foi aberta, mas o Asaas ainda não ligou a proteção. Sem ela, você não recebe por
        aqui.
      </p>
      <div>
        <Button variant={emphasis} disabled={retry.isPending} onClick={() => retry.mutate()}>
          {retry.isPending ? "Ligando…" : "Ligar a proteção"}
        </Button>
      </div>
    </Shell>
  );
}

function DocumentsLink({
  url,
  label,
  emphasis,
}: {
  url: string | null;
  label: string;
  emphasis: ButtonEmphasis;
}) {
  if (url === null) {
    return (
      <p className="text-sm text-muted-foreground">
        O Asaas mandou um e-mail para você com o link para enviar os documentos.
      </p>
    );
  }
  return (
    <div>
      <Button asChild variant={emphasis}>
        <a href={url} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      </Button>
    </div>
  );
}

function ReviewCard({
  view,
  emphasis,
}: {
  view: NonNullable<AsaasReceivingView["asaas"]>;
  emphasis: ButtonEmphasis;
}) {
  if (view.reviewStatus === "rejected") {
    return (
      <Shell badge={<PaymentPill tone="danger">Documentos recusados</PaymentPill>}>
        <p className="text-sm">
          O Asaas não aprovou os documentos. Veja no e-mail do Asaas o motivo e envie de novo.
        </p>
        <DocumentsLink
          url={view.documentsUrl}
          label="Enviar os documentos de novo"
          emphasis={emphasis}
        />
      </Shell>
    );
  }
  const waiting = view.reviewStatus === "awaiting_approval";
  return (
    <Shell
      badge={
        <PaymentPill tone="warning">
          {waiting ? "Documentos em análise" : "Falta enviar os documentos"}
        </PaymentPill>
      }
    >
      <p className="text-sm">
        {waiting
          ? "O Asaas está conferindo seus documentos. Leva até 2 dias úteis; você recebe um e-mail quando aprovar."
          : "Para receber, envie uma foto do seu documento e uma selfie no site do Asaas."}
      </p>
      {waiting ? null : (
        <DocumentsLink
          url={view.documentsUrl}
          label="Enviar documentos no Asaas"
          emphasis={emphasis}
        />
      )}
    </Shell>
  );
}

function ApprovedCard({ fee, since }: { fee: string; since: string }) {
  return (
    <Shell
      badge={
        <PaymentPill tone="success">{`✓ Aprovada · ${formatAbsoluteTime(new Date(since))}`}</PaymentPill>
      }
    >
      <HowItWorks fee={fee} />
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

/** The supplier's Asaas account on Recebimentos: open it, send documents, see it approved. */
export function AsaasReceivingCard(props: {
  supplierId: string;
  view: AsaasReceivingView;
  fee: string;
  emphasis: ButtonEmphasis;
}) {
  const { asaas } = props.view;
  if (!props.view.available) {
    return (
      <Shell badge={<PaymentPill tone="neutral">Em breve</PaymentPill>}>
        <p className="text-sm text-muted-foreground">
          O recebimento pelo SellBridge ainda não foi ligado. Assim que for, você abre sua conta
          aqui.
        </p>
      </Shell>
    );
  }
  if (asaas === null) {
    return (
      <OpenCard
        supplierId={props.supplierId}
        fee={props.fee}
        emphasis={props.emphasis}
        ownAccountsEnabled={props.view.ownAccountsEnabled}
        contractRule={
          props.view.companyOnly
            ? { companyCnpj: props.view.companyCnpj, companyName: props.view.companyName }
            : null
        }
      />
    );
  }
  if (asaas.ownAccount) {
    return <OwnAsaasAccountCard supplierId={props.supplierId} view={asaas} fee={props.fee} />;
  }
  if (asaas.protectionMissing) {
    return <RetryProtection supplierId={props.supplierId} emphasis={props.emphasis} />;
  }
  if (asaas.reviewStatus !== "approved") {
    return <ReviewCard view={asaas} emphasis={props.emphasis} />;
  }
  return <ApprovedCard fee={props.fee} since={asaas.connectedAt} />;
}
