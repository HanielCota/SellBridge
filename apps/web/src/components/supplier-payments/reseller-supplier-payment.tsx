import { ChatRoundDotsIcon, ShieldCheckIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import type { SupplierPayMethod } from "@sellbridge/shared/shipment-payments";
import { RESELLER_HOLD_MESSAGES } from "@sellbridge/shared/receiving-rules";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CardPaymentDialog } from "@/components/payments/card-payment-dialog";
import { PixPaymentDialog } from "@/components/payments/pix-payment-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { confirmAsaasPaymentReturnFn } from "@/features/supplier-payments/asaas.functions";
import {
  confirmSupplierPaymentReturnFn,
  type getResellerSupplierPaymentFn,
  getCardHolderDefaultsFn,
  payParcelByCardFn,
  startSupplierCheckoutFn,
} from "@/features/supplier-payments/supplier-payments.functions";
import {
  protectionSealText,
  showsProtectionSeal,
} from "@/features/supplier-payments/protection-seal";
import { resellerRefundText } from "@/features/supplier-payments/refund-copy";
import type { CardFormInput } from "@/features/supplier-payments/card-form";
import type { PixCharge, SupplierCheckout } from "@/features/supplier-payments/supplier-checkout";
import { resellerSupplierPaymentQueryOptions } from "@/features/supplier-payments/supplier-payments.queries";
import { SUPPORT_HOURS_TEXT } from "@/features/support/response-time";
import { supplierRefundTicketSearch } from "@/features/support/talk-to-support";
import { errorMessage } from "@/lib/errors";
import { PaymentPill, paymentMethodWord, SupplierPaymentBadgeView } from "./supplier-payment-badge";

/** Mercado Pago's return adds `payment_id` to the order page; `envio` names the parcel. */
function returnedPaymentId(shipmentId: string): string | null {
  const search = new URLSearchParams(window.location.search);
  const paymentId = search.get("payment_id");
  if (search.get("envio") !== shipmentId || paymentId === null || !/^\d{1,30}$/.test(paymentId)) {
    return null;
  }
  return paymentId;
}

/** Asaas's page sends the reseller back with `pagamento=asaas`; `envio` names the parcel. */
function returnedFromAsaas(shipmentId: string): boolean {
  const search = new URLSearchParams(window.location.search);
  return search.get("envio") === shipmentId && search.get("pagamento") === "asaas";
}

/** What Mercado Pago appends to the return address, plus the parcel the page was told about. */
const RETURN_PARAMS = [
  "envio",
  "pagamento",
  "payment_id",
  "collection_id",
  "collection_status",
  "status",
  "external_reference",
  "payment_type",
  "merchant_order_id",
  "preference_id",
  "site_id",
  "processing_mode",
  "merchant_account_id",
];

function forgetReturnParams(): void {
  const url = new URL(window.location.href);
  for (const key of RETURN_PARAMS) {
    url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url.toString());
}

/** Reads the payment right after the checkout, so the badge does not wait for the notice. */
function useCheckoutReturn(shipmentId: string) {
  const queryClient = useQueryClient();
  const handled = useRef(false);
  const confirm = useMutation({
    mutationFn: async (providerPaymentId: string | null) =>
      providerPaymentId === null
        ? confirmAsaasPaymentReturnFn({ data: { shipmentId } })
        : confirmSupplierPaymentReturnFn({ data: { shipmentId, providerPaymentId } }),
    onSuccess: (view) => {
      queryClient.setQueryData(resellerSupplierPaymentQueryOptions(shipmentId).queryKey, view);
      if (view.badge.kind === "paid") {
        toast.success(
          view.protectedPayment
            ? "Pagamento confirmado. O valor fica protegido até a entrega."
            : "Pagamento confirmado. O valor já está na conta do fornecedor.",
        );
      }
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  useEffect(() => {
    if (handled.current) {
      return;
    }
    handled.current = true;
    if (returnedFromAsaas(shipmentId)) {
      forgetReturnParams();
      confirm.mutate(null);
      return;
    }
    const paymentId = returnedPaymentId(shipmentId);
    if (paymentId === null) {
      return;
    }
    forgetReturnParams();
    confirm.mutate(paymentId);
  }, [shipmentId, confirm]);
  return confirm.isPending;
}

/** Card first (decision of 04/12/2026), Pix as the other way. Never boleto, which Asaas cannot refund. */
const PAY_CHOICES: readonly {
  method: SupplierPayMethod;
  label: string;
  /** "no cartão", "no Pix": after the total, when the total is known. */
  totalLabel: string;
  primary: boolean;
}[] = [
  { method: "CREDIT_CARD", label: "Pagar com cartão", totalLabel: "no cartão", primary: true },
  { method: "PIX", label: "Pagar com Pix", totalLabel: "no Pix", primary: false },
];

type PayOptions = NonNullable<PaymentView["payOptions"]>;

/** "Pagar R$ 58,56 no cartão" once the fee is known, else the plain label. */
function payLabel(choice: (typeof PAY_CHOICES)[number], options: PayOptions | null): string {
  if (options === null) {
    return choice.label;
  }
  return `Pagar ${formatCents(options[choice.method].totalCents)} ${choice.totalLabel}`;
}

function PayButtons({
  shipmentId,
  options,
  onOpened,
}: {
  shipmentId: string;
  options: PayOptions | null;
  onOpened: (checkout: SupplierCheckout) => void;
}) {
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: (payMethod: SupplierPayMethod) =>
      startSupplierCheckoutFn({ data: { shipmentId, payMethod } }),
    onSuccess: (checkout: SupplierCheckout) => {
      if (checkout.kind === "redirect") {
        window.location.assign(checkout.checkoutUrl);
        return;
      }
      onOpened(checkout);
    },
    onError: async (error) => {
      toast.error(errorMessage(error), { id: "action-error" });
      // The click may have found an earlier payment under review or approved: show it.
      await queryClient.invalidateQueries({
        queryKey: resellerSupplierPaymentQueryOptions(shipmentId).queryKey,
      });
    },
  });
  // The hidden Mercado Pago path stays "Abrindo…" until the browser leaves.
  const leaving = start.isSuccess && start.data.kind === "redirect";
  const busy = start.isPending || leaving;
  return (
    <div className="flex flex-wrap gap-2">
      {PAY_CHOICES.map((choice) => (
        <Button
          key={choice.method}

          variant={choice.primary ? "default" : "outline"}
          disabled={busy}
          onClick={() => start.mutate(choice.method)}
        >
          {busy && start.variables === choice.method
            ? OPENING_TEXT[choice.method]
            : payLabel(choice, options)}
        </Button>
      ))}
    </div>
  );
}

const OPENING_TEXT: Record<SupplierPayMethod, string> = {
  PIX: "Gerando o Pix…",
  CREDIT_CARD: "Abrindo o pagamento…",
};

const PIX_CHECK_INTERVAL_IN_MS = 4000;

/**
 * While the Pix window is open the payment is read every few seconds (the gateway's notice
 * updates it), and checked with the gateway when the reseller comes back from the bank app.
 */
function usePixWaiting(shipmentId: string, open: boolean, paid: boolean, close: () => void) {
  const queryClient = useQueryClient();
  useQuery({
    ...resellerSupplierPaymentQueryOptions(shipmentId),
    refetchInterval: open ? PIX_CHECK_INTERVAL_IN_MS : false,
  });
  useEffect(() => {
    const queryKey = resellerSupplierPaymentQueryOptions(shipmentId).queryKey;
    const checkOnReturn = async () => {
      if (!open || document.visibilityState !== "visible") {
        return;
      }
      try {
        queryClient.setQueryData(
          queryKey,
          await confirmAsaasPaymentReturnFn({ data: { shipmentId } }),
        );
      } catch {
        // The regular reading above still catches the payment.
        await queryClient.invalidateQueries({ queryKey });
      }
    };
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => document.removeEventListener("visibilitychange", checkOnReturn);
  }, [open, shipmentId, queryClient]);
  useEffect(() => {
    if (open && paid) {
      close();
      toast.success("Pix recebido. O valor fica protegido até a entrega.");
    }
  }, [open, paid, close]);
}

type PaymentView = Awaited<ReturnType<typeof getResellerSupplierPaymentFn>>;

const NOT_OFFERED_MESSAGE = "O pagamento ao fornecedor pelo SellBridge ainda não foi ligado.";

/**
 * Why the reseller cannot pay here now: the reason the server gave, or that paying suppliers
 * through SellBridge is not switched on. A parcel waiting for the account already says so above.
 */
function WhyNotPaid({ view }: { view: PaymentView }) {
  if (view.badge.kind === "not_offered") {
    return <p className="text-sm">{NOT_OFFERED_MESSAGE}</p>;
  }
  const blocked =
    view.badge.kind === "no_account" ||
    view.badge.kind === "reviewing" ||
    (view.badge.kind === "waiting" && !view.canPay);
  if (!blocked || view.refusal === null || view.preparationHold === "receiving_account") {
    return null;
  }
  return <p className="text-sm">{view.refusal}</p>;
}

/** The seal on a protected payment, with Guilherme's words (15/11/2026). */
function ProtectedSeal({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-emerald-700 px-3 py-2 text-sm font-medium text-white">
      <Icon icon={ShieldCheckIcon} aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      {text}
    </p>
  );
}

/**
 * The way to the team for a refund it makes by hand: a ticket already about the order and the
 * amount, or the ticket the reseller opened before, never a second one.
 */
function ManualRefundAction({ view }: { view: PaymentView }) {
  const manual = view.manualRefund;
  if (manual === null || view.badge.kind !== "refunding") {
    return null;
  }
  const link =
    manual.ticketId === null ? (
      <Link
        to="/suporte/novo"
        search={supplierRefundTicketSearch({
          id: manual.orderId,
          name: manual.orderName,
          amount: formatCents(view.amountCents),
        })}
      >
        <Icon icon={ChatRoundDotsIcon} aria-hidden="true" />
        Pedir a devolução à equipe
      </Link>
    ) : (
      <Link to="/suporte/$ticketId" params={{ ticketId: manual.ticketId }}>
        <Icon icon={ChatRoundDotsIcon} aria-hidden="true" />
        Ver o chamado deste pedido
      </Link>
    );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button asChild variant="outline">
        {link}
      </Button>
      <span className="text-sm text-muted-foreground">{SUPPORT_HOURS_TEXT}</span>
    </div>
  );
}

/** "Produtos R$ 56,90 + tarifa do pagamento: R$ 1,66 no cartão ou R$ 0,99 no Pix." */
function FeeLine({ options }: { options: PayOptions | null }) {
  if (options === null) {
    return (
      <span className="text-sm text-muted-foreground">
        Cartão de crédito à vista ou Pix. O valor fica guardado e só vai para o fornecedor depois da
        entrega.
      </span>
    );
  }
  return (
    <span className="text-sm text-muted-foreground">
      Valor dos produtos mais a tarifa do pagamento: {formatCents(options.CREDIT_CARD.feeCents)} no
      cartão à vista ou {formatCents(options.PIX.feeCents)} no Pix. O valor fica guardado e só vai
      para o fornecedor depois da entrega.
    </span>
  );
}

function PayNow(props: {
  shipmentId: string;
  amountCents: number;
  options: PayOptions | null;
  onOpened: (checkout: SupplierCheckout) => void;
}) {
  return (
    <>
      <p className="flex items-baseline gap-1.5">
        <span className={props.options === null ? "sr-only" : "text-sm text-muted-foreground"}>
          {props.options === null ? "Valor:" : "Produtos"}
        </span>
        <strong className="text-2xl font-semibold">{formatCents(props.amountCents)}</strong>
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PayButtons
          shipmentId={props.shipmentId}
          options={props.options}
          onOpened={props.onOpened}
        />
        <FeeLine options={props.options} />
      </div>
    </>
  );
}

const PAYEE_LINE = "Pagamento ao fornecedor deste pedido. O valor fica guardado até a entrega.";

/** Pays the open card charge and shows the payment as it now stands. */
function useCardPayment(shipmentId: string, close: () => void) {
  const queryClient = useQueryClient();
  return async (card: CardFormInput) => {
    const view = await payParcelByCardFn({ data: { shipmentId, card } });
    queryClient.setQueryData(resellerSupplierPaymentQueryOptions(shipmentId).queryKey, view);
    close();
    toast.success(
      view.badge.kind === "paid"
        ? "Cartão aprovado. O valor fica protegido até a entrega."
        : "Pagamento em análise. Avisamos aqui assim que for aprovado.",
    );
  };
}

/** The Pix and card windows a click on the pay buttons opens, inside SellBridge. */
function usePaymentDialogs(shipmentId: string, paid: boolean) {
  const [pix, setPix] = useState<PixCharge | null>(null);
  /** What the open charge asks, the payment fee included. */
  const [chargedCents, setChargedCents] = useState<number | null>(null);
  const [open, setOpen] = useState<"pix" | "card" | null>(null);
  const close = () => setOpen(null);
  usePixWaiting(shipmentId, open === "pix", paid, close);
  const payByCard = useCardPayment(shipmentId, close);
  // Read when the card window opens, so its contact fields come filled; never cached for later.
  const contact = useQuery({
    queryKey: ["card-holder-defaults"],
    queryFn: () => getCardHolderDefaultsFn(),
    enabled: open === "card",
    gcTime: 0,
  });
  const onOpened = (checkout: SupplierCheckout) => {
    if (checkout.kind !== "redirect") {
      setChargedCents(checkout.amountCents);
    }
    if (checkout.kind === "pix") {
      setPix(checkout.pix);
      setOpen("pix");
      return;
    }
    if (checkout.kind === "card") {
      setOpen("card");
    }
  };
  const dialogs = (productsCents: number) => {
    const amountCents = chargedCents ?? productsCents;
    return (
      <>
        {pix === null ? null : (
          <PixPaymentDialog
            open={open === "pix"}
            onOpenChange={(isOpen) => setOpen(isOpen ? "pix" : null)}
            amountCents={amountCents}
            payeeLine={PAYEE_LINE}
            pix={pix}
          />
        )}
        {open === "card" && contact.data !== undefined ? (
          <CardPaymentDialog
            open
            onOpenChange={(isOpen) => setOpen(isOpen ? "card" : null)}
            amountCents={amountCents}
            payeeLine={PAYEE_LINE}
            contact={contact.data}
            onPay={payByCard}
          />
        ) : null}
      </>
    );
  };
  return { onOpened, dialogs };
}

/** "R$ 59,90 pagos por Pix": the gateway is named only on the hidden Mercado Pago path. */
function PaidLine({ view }: { view: PaymentView }) {
  if (view.badge.kind !== "paid") {
    return null;
  }
  const method = paymentMethodWord(view.badge.method);
  const gateway = view.provider === "mercado_pago" ? " no Mercado Pago" : "";
  return (
    <p className="text-sm">
      {formatCents(view.amountCents)} pagos{method === null ? "" : ` por ${method}`}
      {gateway}.
    </p>
  );
}

/**
 * The reseller pays the parcel's supplier inside SellBridge, or sees that it was paid (and when), or
 * why it cannot pay here yet. Mercado Pago is hidden since 18/11/2026; it is named
 * only for a payment that already went through it.
 */
export function ResellerSupplierPayment({ shipmentId }: { shipmentId: string }) {
  const query = useQuery(resellerSupplierPaymentQueryOptions(shipmentId));
  const confirming = useCheckoutReturn(shipmentId);
  const payment = usePaymentDialogs(shipmentId, query.data?.badge.kind === "paid");
  if (query.isPending || confirming) {
    return <Skeleton className="h-24 rounded-2xl" />;
  }
  if (query.data === undefined) {
    return null;
  }
  const view = query.data;
  const refundText = resellerRefundText(view);
  return (
    // The order page's "Pagar o fornecedor" lands here.
    <div
      id={`supplier-payment-${shipmentId}`}
      tabIndex={-1}
      className="grid scroll-mt-24 gap-2.5 rounded-2xl bg-muted/70 p-4 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">Pagamento ao fornecedor</span>
        {view.badge.kind === "no_account" ? (
          // Their missing account is the supplier's to fix: the reseller only learns there is
          // nothing to pay yet.
          <PaymentPill tone="neutral">Ainda não precisa pagar</PaymentPill>
        ) : (
          <SupplierPaymentBadgeView badge={view.badge} paidWord="Fornecedor pago" />
        )}
      </div>
      {showsProtectionSeal(view) ? <ProtectedSeal text={protectionSealText(view.badge)} /> : null}
      {view.canPay ? (
        <PayNow
          shipmentId={shipmentId}
          amountCents={view.amountCents}
          options={view.payOptions}
          onOpened={payment.onOpened}
        />
      ) : null}
      {payment.dialogs(view.amountCents)}
      <PaidLine view={view} />
      {refundText === null ? null : <p className="text-sm">{refundText}</p>}
      <ManualRefundAction view={view} />
      {view.preparationHold === null ? null : (
        <p className="text-sm font-medium">{RESELLER_HOLD_MESSAGES[view.preparationHold]}</p>
      )}
      <WhyNotPaid view={view} />
    </div>
  );
}
