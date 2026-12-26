import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { contactWarning } from "@/features/fulfillment/contact-warning";
import {
  forwardBlockers,
  linksProductsOnOrder,
  onlyLinkableBlockers,
  type ForwardItem,
} from "@/features/fulfillment/forward-blockers";
import {
  addressReady,
  type ForwardStepId,
  hasMarketplaceLabel,
  recipientReady,
} from "@/features/fulfillment/forward-steps";
import type { forwardOrderFn } from "@/features/fulfillment/fulfillment.functions";
import { marketplaceAddressNote } from "@/features/fulfillment/marketplace-address-note";
import { payLaterSentence } from "@/features/orders/order-next-step";
import {
  AddressCheck,
  FORWARD_FIELD_ID_PREFIX,
  RecipientField,
} from "./forward-steps/address-step";
import { OrderLossNotice } from "@/components/orders/order-loss-notice";
import { ForwardSummary } from "./forward-steps/forward-summary";
import { LabelStep } from "./forward-steps/label-step";
import {
  LABEL_PER_PARCEL,
  TYPED_SALE_LABEL_QUESTIONS,
  TypedSaleLabelStep,
} from "./forward-steps/typed-sale-label-step";
import { SUPPLIER_MAKES_LABEL_MESSAGE } from "@/features/fulfillment/shopee-label-maker";
import { ContinueButton, ForwardStepFrame, StepFooter } from "./forward-steps/step-frame";
import { useForwardSteps } from "./forward-steps/use-forward-steps";
import { LinkProductsPicker } from "./link-products/link-products-picker";
import { Field } from "./shipment-field";

type Detail = Awaited<
  ReturnType<typeof import("@/features/fulfillment/fulfillment.functions").getFulfillmentFn>
>;
type ForwardState = ReturnType<typeof useForwardSteps>;

/** An item with no product, sold on Shopee or Mercado Livre: the reseller ties it to the catalog. */
function isLinkable(detail: Detail, item: Detail["items"][number]): boolean {
  return linksProductsOnOrder(detail.order.marketplace) && item.supplierId === null;
}

const STEP_QUESTIONS: Record<ForwardStepId, string> = {
  label: "Importe a etiqueta do pedido: o destinatário e o endereço se preenchem sozinhos.",
  recipient: "Confira o nome de quem vai receber o pacote.",
  address: "Confira o endereço de entrega.",
  items: "Confira os produtos e quem envia cada um.",
  send: "Confira tudo antes de mandar.",
};

function stepQuestion({ step, sentLabel }: ForwardState): string {
  return step === "label" && sentLabel.source !== "store"
    ? TYPED_SALE_LABEL_QUESTIONS[sentLabel.source]
    : STEP_QUESTIONS[step];
}

/**
 * Forwarding an order, one step at a time: the label fills the recipient and the address, the
 * reseller checks each part, and the last step creates the supplier orders. A div, not a form:
 * Enter in a field must not send, and the Shopee pickup confirmation is a form of its own.
 */
export function ForwardForm({
  detail,
  onForwarded,
  onItemLinked,
}: {
  detail: Detail;
  onForwarded: (links: Awaited<ReturnType<typeof forwardOrderFn>>) => Promise<void>;
  onItemLinked: () => Promise<void>;
}) {
  const state = useForwardSteps(detail, onForwarded);
  return (
    // The order page's "Enviar ao fornecedor" lands here.
    <div id="forward-form" tabIndex={-1} className="scroll-mt-24 outline-none">
      <ForwardStepFrame
        steps={state.steps}
        current={state.step}
        question={stepQuestion(state)}
        footer={<ForwardStepFooter detail={detail} state={state} />}
      >
        <StepContent detail={detail} state={state} onItemLinked={onItemLinked} />
      </ForwardStepFrame>
    </div>
  );
}

function StepContent({
  detail,
  state,
  onItemLinked,
}: {
  detail: Detail;
  state: ForwardState;
  onItemLinked: () => Promise<void>;
}) {
  const { marketplace } = detail.order;
  if (state.step === "label" && state.sentLabel.source !== "store") {
    return <TypedSaleLabelStep sentLabel={state.sentLabel} onAddress={state.importAddress} />;
  }
  if (state.step === "label" && hasMarketplaceLabel(marketplace)) {
    return (
      <LabelStep
        orderId={detail.order.id}
        marketplace={marketplace}
        addressFilled={addressReady(state.address, marketplace) && recipientReady(state.address)}
        lookupNote={state.lookupNote}
        onAddress={state.importAddress}
      />
    );
  }
  if (state.step === "recipient") {
    return (
      <RecipientField address={state.address} errors={state.errors} onChange={state.changeField} />
    );
  }
  if (state.step === "address") {
    return (
      <>
        {detail.order.marketplaceAddress === null ? null : (
          <p className="text-sm text-muted-foreground">{marketplaceAddressNote(marketplace)}</p>
        )}
        <AddressCheck
          address={state.address}
          marketplace={marketplace}
          errors={state.errors}
          onChange={state.changeField}
          onCepAddress={state.applyCepAddress}
        />
      </>
    );
  }
  if (state.step === "items") {
    return <ItemsCheck detail={detail} onItemLinked={onItemLinked} />;
  }
  return <SendCheck detail={detail} state={state} />;
}

function ForwardStepFooter({ detail, state }: { detail: Detail; state: ForwardState }) {
  if (state.step === "send") {
    return (
      <StepFooter onBack={state.back}>
        <ForwardButton
          pending={state.forward.isPending}
          ownsItems={hasOwnItems(detail)}
          blocked={detailBlockers(detail).length > 0 || detail.order.status !== "paid"}
          onSend={state.submit}
        />
      </StepFooter>
    );
  }
  const blockedHere = state.step === "items" && detailBlockers(detail).length > 0;
  // Before the label is read, importing it is the step's main button.
  const marketplace = detail.order.marketplace;
  const addressMissing = !(
    addressReady(state.address, marketplace) && recipientReady(state.address)
  );
  // The label that must go along has no way around it: "Continuar" says it is missing.
  const labelIsRequired = state.sentLabel.source === "required";
  const labelStillMissing =
    state.step === "label" && (labelIsRequired ? state.sentLabel.label === null : addressMissing);
  return (
    <StepFooter onBack={state.back}>
      {blockedHere ? null : (
        <ContinueButton
          onContinue={state.next}
          secondary={labelStillMissing}
          label={labelStillMissing && !labelIsRequired ? "Continuar sem a etiqueta" : "Continuar"}
        />
      )}
    </StepFooter>
  );
}

function hasOwnItems(detail: Detail): boolean {
  return detail.items.some((item) => item.catalogKind === "seller");
}

function forwardItemsOf(detail: Detail): ForwardItem[] {
  return detail.items.map((item) => ({ ...item, linkable: isLinkable(detail, item) }));
}

/** Why the order cannot be forwarded, item by item, and where to get it solved. */
function detailBlockers(detail: Detail): string[] {
  return forwardBlockers(forwardItemsOf(detail));
}

function ItemsCheck({
  detail,
  onItemLinked,
}: {
  detail: Detail;
  onItemLinked: () => Promise<void>;
}) {
  const blockers = detailBlockers(detail);
  const linkable = detail.items.filter((item) => isLinkable(detail, item));
  return (
    <div className="space-y-3">
      <ul className="space-y-2 text-sm">
        {detail.items.map((item) => (
          <li key={item.id} className="grid gap-2">
            <span>
              {item.quantity} × {item.title} ·{" "}
              <span className={item.supplierId ? "text-muted-foreground" : "text-destructive"}>
                {item.catalogKind === "seller"
                  ? "Você envia este item"
                  : (item.supplierName ?? "Sem fornecedor vinculado")}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {linkable.length > 0 ? <LinkProductsPicker items={linkable} onLinked={onItemLinked} /> : null}
      {blockers.length > 0 && !onlyLinkableBlockers(forwardItemsOf(detail)) ? (
        <ForwardBlockersNotice detail={detail} blockers={blockers} />
      ) : null}
    </div>
  );
}

function ForwardBlockersNotice({
  detail,
  blockers,
}: {
  detail: Detail;
  blockers: readonly string[];
}) {
  const allLinkable = onlyLinkableBlockers(forwardItemsOf(detail));
  return (
    <div role="alert" className="grid gap-2 rounded-2xl bg-destructive/10 p-3 text-sm">
      <p className="font-medium text-destructive">Este pedido não pode ser encaminhado agora:</p>
      <ul className="grid list-disc gap-1 pl-5">
        {blockers.map((blocker) => (
          <li key={blocker}>{blocker}</li>
        ))}
      </ul>
      <p>
        {allLinkable
          ? "Não achou o produto no catálogo? Ele pode ter saído de venda. Fale com a gente pelo chamado que ajudamos com este pedido."
          : "Cancele o pedido no marketplace ou abra um chamado para a equipe resolver."}{" "}
        <Link to="/suporte/novo" className="font-medium underline underline-offset-4">
          Abrir chamado
        </Link>
      </p>
    </div>
  );
}

/** The last step: what goes to the supplier, the optional instructions and what comes next. */
function SendCheck({ detail, state }: { detail: Detail; state: ForwardState }) {
  return (
    <div className="space-y-4">
      <OrderLossNotice lossCents={detail.lossCents} />
      <ForwardSummary
        address={state.address}
        items={detail.items}
        labelFileName={state.sentLabel.label?.fileName ?? null}
        onEdit={state.edit}
      />
      {state.sentLabel.source === "per_parcel" ? (
        <p className="text-sm text-muted-foreground">{LABEL_PER_PARCEL}</p>
      ) : null}
      {state.supplierMakesLabel ? (
        <p className="text-sm text-muted-foreground">{SUPPLIER_MAKES_LABEL_MESSAGE}</p>
      ) : null}
      <NotesField state={state} ownsItems={hasOwnItems(detail)} />
      <PreparationExplanation
        ownsItems={hasOwnItems(detail)}
        payLater={payLaterSentence(detail.items, detail.supplierPayCents)}
      />
    </div>
  );
}

/** Optional: most orders go without a word to the supplier. */
function NotesField({ state, ownsItems }: { state: ForwardState; ownsItems: boolean }) {
  return (
    <Field
      id={`${FORWARD_FIELD_ID_PREFIX}notes`}
      label={
        ownsItems ? "Instruções de envio (opcional)" : "Instruções para o fornecedor (opcional)"
      }
      placeholder="Ex.: conferir o tamanho antes de embalar"
      value={state.notes}
      // Pointed out when leaving the field or sending: a long order number looks like a phone
      // until it is typed in full.
      error={state.errors.notes ?? (state.notesChecked ? contactWarning(state.notes) : null)}
      onBlur={() => state.setNotesChecked(true)}
      onChange={state.changeNotes}
    />
  );
}

function ForwardButton({
  pending,
  ownsItems,
  blocked,
  onSend,
}: {
  pending: boolean;
  ownsItems: boolean;
  blocked: boolean;
  onSend: () => void;
}) {
  const idleLabel = ownsItems ? "Preparar envios" : "Enviar pedido ao fornecedor";
  return (
    // The label is long: on a narrow phone it wraps inside the button instead of overflowing.
    <Button
      type="button"
      className="h-auto min-h-11 w-full py-2 text-balance whitespace-normal sm:w-auto"
      disabled={pending || blocked}
      onClick={onSend}
    >
      {pending ? "Enviando…" : idleLabel}
    </Button>
  );
}

/** One line on the money: what the reseller pays and when the supplier gets it. */
function PreparationExplanation({
  ownsItems,
  payLater,
}: {
  ownsItems: boolean;
  payLater: string | null;
}) {
  if (payLater !== null) {
    return (
      <p className="text-sm font-medium">
        {payLater} O dinheiro só vai para o fornecedor depois da entrega.
      </p>
    );
  }
  if (ownsItems) {
    return <p className="text-sm">Você prepara e envia seus produtos.</p>;
  }
  return null;
}
