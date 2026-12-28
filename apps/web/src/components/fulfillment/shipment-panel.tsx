import {
  printsIdentificationLabel,
  printsShipmentDocuments,
} from "@/features/fulfillment/shipment-prints";
import {
  PREPARATION_HOLD_LABELS,
  SUPPLIER_HOLD_LABELS,
  type PreparationHold,
} from "@sellbridge/shared/receiving-rules";
import {
  DELIVERY_CONFIRMED_BY,
  DISPATCHED_FULFILLMENT_STATUSES,
  shipmentUpdateSchema,
  type DeliveryAddress,
  type FulfillmentStatus,
  SETTLED_FULFILLMENT_STATUSES,
  type ShipmentOperator,
} from "@sellbridge/shared/schemas";
import { SHIPMENT_DELAY_LABELS, type ShipmentDelay } from "@sellbridge/shared/shipment-delay";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { DotTimeline, DotTimelineItem } from "@/components/data/dot-timeline";
import { ShipmentDates } from "./shipment-dates";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { TextareaField } from "@/components/form/textarea-field";
import { type StatusTone, TONE_DOT_CLASSES, TonePill } from "@/components/data/tone-status";
import { RESELLER_PAYMENT_DUE_LABEL } from "@/features/supplier-payments/payment-due";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { contactWarning } from "@/features/fulfillment/contact-warning";
import {
  dispatchFieldErrors,
  dispatchFieldsFor,
  type DispatchFieldErrors,
} from "@/features/fulfillment/dispatch-fields";
import { printShipment } from "@/features/fulfillment/print-shipment";
import { resellerStepNote } from "@/features/fulfillment/reseller-step-note";
import {
  RESELLER_WAITS_FOR_ACCEPT,
  resellerWaitsForAccept,
  shipmentNextStep,
} from "@/features/fulfillment/shipment-next-step";
import {
  FULFILLMENT_TONES,
  historyNote,
  shipmentTimeline,
  comingBackLabel,
  shipmentStatusLabel,
  supplierShipmentStatusLabel,
} from "@/features/fulfillment/shipment-timeline";
import { trackingLine } from "@/features/fulfillment/tracking-line";
import {
  LABEL_DISPATCH_HINT,
  ShipmentActionHint,
  ShipmentActionIcon,
  StepButton,
} from "./shipment-hints";

import { Field } from "./shipment-field";
export { Field } from "./shipment-field";
import { CorrectTrackingCode } from "./correct-tracking-code";
import { OwnShipmentActions } from "./own-shipment-actions";
import { OrderMessages } from "./order-messages";
import { splitShipmentEvents } from "@/features/fulfillment/order-messages";

export interface ShipmentView {
  catalogKind?: "seller" | "supplier";
  /** The reseller still owes the supplier: the parcel's tag says only that. */
  paymentDue?: boolean;
  /** It left before the sale was cancelled or returned: the tag says it is coming back. */
  comingBack?: boolean;
  id: string;
  supplierName: string;
  status: FulfillmentStatus;
  /** Null on a supplier link once the parcel or the order is over: the buyer's data stops there. */
  address: DeliveryAddress | null;
  items: { title: string; sku: string; quantity: number }[];
  notes: string;
  carrier: string | null;
  trackingCode: string | null;
  trackingUrl: string | null;
  /** Where carrier and tracking came from before dispatch, e.g. "do Mercado Livre". */
  trackingFromChannel?: string | null;
  /** Where the tracking code comes from while it has not arrived, shown under its field. */
  trackingHint?: string | null;
  /** The marketplace's dates and what is late; absent on the supplier link. */
  estimatedDeliveryAt?: Date | null;
  dispatchDeadlineAt?: Date | null;
  /** By when the supplier must accept and dispatch, while the parcel is still with it. */
  acceptBy?: Date | null;
  dispatchBy?: Date | null;
  delay?: ShipmentDelay | null;
  /** Waiting for the supplier's receiving account or the reseller's payment. */
  preparationHold?: PreparationHold | null;
  events: { id: string; status: FulfillmentStatus; actor: string; note: string; createdAt: Date }[];
}

export function ShipmentPanel({
  shipment,
  externalOrderId,
  onUpdate,
  children,
  blocked = false,
  actsAs = "reseller",
  showHistory = true,
  payment = null,
  invoice = null,
  cancelNote = null,
  marketplaceDispatch = null,
}: {
  shipment: ShipmentView;
  /** The parcel ships on the marketplace label: used when the form has no tracking code. */
  marketplaceDispatch?: MarketplaceDispatch | null;
  /** The parcel's NF-e, once issued. */
  invoice?: React.ReactNode;
  /** Whether the supplier was paid for the parcel, under its name. */
  payment?: React.ReactNode;
  /** What cancelling does to the money already paid, shown in the cancel dialog. */
  cancelNote?: React.ReactNode;
  externalOrderId: string;
  blocked?: boolean;
  /** Who works the panel: the supplier (by link) cannot declare the delivery. */
  actsAs?: ShipmentOperator;
  /** Off where the tracking card above already shows the same history. */
  showHistory?: boolean;
  onUpdate: (input: ReturnType<typeof shipmentUpdateSchema.parse>) => Promise<unknown>;
  children?: React.ReactNode;
}) {
  const update = useShipmentUpdate(shipment, onUpdate, marketplaceDispatch);
  const next = shipmentNextStep(shipment.status, actsAs, shipment.catalogKind);
  const closed = SETTLED_FULFILLMENT_STATUSES.includes(shipment.status);
  return (
    <section className="surface-card space-y-4 rounded-2xl bg-card p-5">
      <ShipmentSummary shipment={shipment} payment={payment} viewer={actsAs} />
      <ShipmentToolbar shipment={shipment} externalOrderId={externalOrderId} operator={actsAs}>
        {children}
      </ShipmentToolbar>
      {invoice}
      {closed ? null : shipment.catalogKind === "seller" ? (
        <OwnShipmentActions update={update} shipment={shipment} next={blocked ? null : next} />
      ) : (
        <ShipmentActions
          update={update}
          shipment={shipment}
          next={blocked ? null : next}
          actsAs={actsAs}
          quietStep={payment !== null}
          cancelNote={cancelNote}
        />
      )}
      {shipment.status === "shipped" && shipment.trackingCode !== null && !blocked ? (
        <CorrectTrackingCode
          shipment={{ ...shipment, trackingCode: shipment.trackingCode }}
          onUpdate={onUpdate}
        />
      ) : null}
      {shipment.catalogKind === "seller" ? null : (
        <OrderMessages shipment={shipment} reader={actsAs} canWrite={!closed} onUpdate={onUpdate} />
      )}
      {showHistory ? <ShipmentHistory shipment={shipment} reader={actsAs} /> : null}
    </section>
  );
}
/** Printing, plus whatever the page adds (the reseller's link, the official label). */
function ShipmentToolbar({
  shipment,
  externalOrderId,
  operator,
  children,
}: {
  shipment: ShipmentView;
  externalOrderId: string;
  operator: ShipmentOperator;
  children?: React.ReactNode;
}) {
  return (
    // On the narrowest phones a long label wraps inside its button instead of overflowing.
    <div className="flex flex-wrap gap-2 [&>*]:h-auto [&>*]:min-h-9 [&>*]:max-w-full [&>*]:py-1.5 [&>*]:whitespace-normal">
      {/* Both documents carry the buyer's address, which a finished supplier link no longer has. */}
      {shipment.address && printsShipmentDocuments(operator, shipment.catalogKind) ? (
        <>
          {printsIdentificationLabel(shipment.preparationHold) ? (
            <ShipmentActionHint action="printLabel" operator={operator}>
              <Button
                variant="outline"
                onClick={() => printShipment(shipment, externalOrderId, "label")}
              >
                <ShipmentActionIcon action="printLabel" />
                Imprimir etiqueta de identificação
              </Button>
            </ShipmentActionHint>
          ) : null}
          <ShipmentActionHint action="printOrder" operator={operator}>
            <Button
              variant="outline"
              onClick={() => printShipment(shipment, externalOrderId, "order")}
            >
              <ShipmentActionIcon action="printOrder" />
              {shipment.catalogKind === "seller"
                ? "Imprimir lista de separação"
                : "Imprimir ordem de fornecimento"}
            </Button>
          </ShipmentActionHint>
        </>
      ) : null}
      {children}
    </div>
  );
}

export type ShipmentUpdate = ReturnType<typeof useShipmentUpdate>;

/** Ships the parcel on the marketplace label; the server reads the code the form does not have. */
export type MarketplaceDispatch = (input: { carrier: string; note: string }) => Promise<unknown>;

/**
 * Carrier and tracking in the form: what the parcel holds until the person types. The code may
 * arrive with the form open (read from the marketplace, label just printed), and never replaces
 * what was typed.
 */
function useDispatchFieldValues(shipment: ShipmentView) {
  const [carrier, setCarrier] = useState<string | null>(null);
  const [trackingCode, setTrackingCode] = useState<string | null>(null);
  const [trackingUrl, setTrackingUrl] = useState<string | null>(null);
  return {
    carrier: carrier ?? shipment.carrier ?? "",
    setCarrier,
    trackingCode: trackingCode ?? shipment.trackingCode ?? "",
    setTrackingCode,
    trackingUrl: trackingUrl ?? shipment.trackingUrl ?? "",
    setTrackingUrl,
  };
}

/** Whether the panel is still open when an answer arrives: closed, its fields say nothing. */
function useIsOpen(): () => boolean {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return () => open.current;
}

const NO_DISPATCH_FIELD_ERRORS: DispatchFieldErrors = { carrier: null, trackingCode: null };

/** What dispatch needs: carrier and tracking, each with what is missing right under it. */
function DispatchFields({
  update,
  errors,
  onEdit,
  trackingHint,
}: {
  update: ShipmentUpdate;
  errors: DispatchFieldErrors;
  /** Clears the warning of the field being fixed. */
  onEdit: (field: keyof DispatchFieldErrors) => void;
  trackingHint: string | null;
}) {
  // What is typed after the request left would be lost without a word.
  const sending = update.mutation.isPending;
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2">
      <Field
        label="Transportadora"
        value={update.carrier}
        readOnly={sending}
        error={errors.carrier}
        onChange={(value) => {
          update.setCarrier(value);
          onEdit("carrier");
        }}
      />
      {/* Codes and links are typed exactly: no capital first letter or "correction" on phones. */}
      <Field
        label="Código de rastreio"
        value={update.trackingCode}
        readOnly={sending}
        error={errors.trackingCode}
        hint={trackingHint}
        onChange={(value) => {
          update.setTrackingCode(value);
          onEdit("trackingCode");
        }}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
      />
      <div className="sm:col-span-2">
        <Field
          label="Link de rastreio (opcional)"
          value={update.trackingUrl}
          readOnly={sending}
          onChange={update.setTrackingUrl}
          type="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
    </div>
  );
}

/**
 * The note that goes with the next step or the cancel: a contact in it never leaves the form.
 * Talking to the other side is in "Mensagens do pedido".
 */
function useStepNote(update: ShipmentUpdate) {
  const [noteError, setNoteError] = useState<string | null>(null);
  const contactInNote = contactWarning(update.note);
  // A contact is pointed out when leaving the field or sending, not on every key: a long order
  // number looks like a phone until it is typed in full.
  const sendWithNote = (status: FulfillmentStatus) => {
    if (contactInNote !== null) {
      setNoteError(contactInNote);
      return;
    }
    update.mutation.mutate({ status, note: update.note });
  };
  return { noteError, setNoteError, contactInNote, sendWithNote };
}

/**
 * Checks carrier and tracking before shipping, so what is missing shows next to its field
 * instead of in a passing toast; the other steps go straight out.
 */
function useDispatchCheck(
  update: ShipmentUpdate,
  sendWithNote: (status: FulfillmentStatus) => void,
) {
  const [errors, setErrors] = useState(NO_DISPATCH_FIELD_ERRORS);
  const advance = (step: FulfillmentStatus) => {
    if (step === "shipped") {
      const missing = dispatchFieldErrors(update, update.marketplaceDispatch !== null);
      setErrors(missing);
      if (missing.carrier !== null || missing.trackingCode !== null) {
        return;
      }
    }
    sendWithNote(step);
  };
  const clear = (field: keyof DispatchFieldErrors) => {
    setErrors((current) => ({ ...current, [field]: null }));
    if (field === "trackingCode") {
      update.setCodeError(null);
    }
  };
  const shown = { ...errors, trackingCode: errors.trackingCode ?? update.codeError };
  return { errors: shown, clear, advance };
}

/** The dispatch fields, and the channel's word when the code came from it. */
function DispatchStep({
  update,
  shipment,
  check,
}: {
  update: ShipmentUpdate;
  shipment: ShipmentView;
  check: ReturnType<typeof useDispatchCheck>;
}) {
  // Only while the fields still hold what the channel sent: an edited code is the supplier's.
  const untouchedFromChannel =
    shipment.trackingFromChannel != null &&
    update.carrier === (shipment.carrier ?? "") &&
    update.trackingCode === shipment.trackingCode;
  return (
    <>
      <DispatchFields
        update={update}
        errors={check.errors}
        onEdit={check.clear}
        trackingHint={shipment.trackingHint ?? null}
      />
      {untouchedFromChannel ? (
        <p className="text-footnote text-muted-foreground">
          Veio {shipment.trackingFromChannel}: confira e marque como enviado. Não precisa digitar
          nada.
        </p>
      ) : null}
    </>
  );
}

function labelDispatchHint(update: ShipmentUpdate, next: FulfillmentStatus): string | undefined {
  return next === "shipped" && update.marketplaceDispatch !== null
    ? LABEL_DISPATCH_HINT
    : undefined;
}

function ShipmentActions({
  update,
  shipment,
  next,
  actsAs,
  quietStep,
  cancelNote,
}: {
  update: ShipmentUpdate;
  shipment: ShipmentView;
  next: FulfillmentStatus | null;
  actsAs: ShipmentOperator;
  quietStep: boolean;
  cancelNote: React.ReactNode;
}) {
  const { noteError, setNoteError, contactInNote, sendWithNote } = useStepNote(update);
  const check = useDispatchCheck(update, sendWithNote);
  const pending = update.mutation.isPending;
  return (
    <div className="space-y-3">
      <WhoActsNext shipment={shipment} actsAs={actsAs} />
      {next === "shipped" ? (
        <DispatchStep update={update} shipment={shipment} check={check} />
      ) : null}
      <Field
        label="Observação da etapa (opcional)"
        value={update.note}
        error={noteError}
        onBlur={() => setNoteError(contactInNote)}
        onChange={(value) => {
          update.setNote(value);
          setNoteError(null);
        }}
      />
      <ResellerStepNote actsAs={actsAs} next={next} catalogKind={shipment.catalogKind} />
      <div className="flex flex-wrap gap-2">
        {next ? (
          <StepButton
            next={next}
            operator={actsAs}
            disabled={pending}
            onAdvance={() => check.advance(next)}
            quiet={quietStep}
            hint={labelDispatchHint(update, next)}
          />
        ) : null}
        {DISPATCHED_FULFILLMENT_STATUSES.includes(shipment.status) ? null : (
          <CancelShipment
            update={update}
            supplierName={shipment.supplierName}
            actsAs={actsAs}
            moneyNote={cancelNote}
          />
        )}
      </div>
    </div>
  );
}

/** A step this viewer does not take: say who takes it instead of offering a button. */
function WhoActsNext({ shipment, actsAs }: { shipment: ShipmentView; actsAs: ShipmentOperator }) {
  if (resellerWaitsForAccept(shipment.status, actsAs, shipment.catalogKind)) {
    return <p className="text-sm text-muted-foreground">{RESELLER_WAITS_FOR_ACCEPT}</p>;
  }
  if (actsAs === "supplier" && shipment.status === "shipped") {
    return <p className="text-sm text-muted-foreground">{DELIVERY_CONFIRMED_BY}</p>;
  }
  return null;
}

/** Only the reseller records a supplier's step on their behalf, so only they get the sentence. */
function ResellerStepNote(props: {
  actsAs: ShipmentOperator;
  next: FulfillmentStatus | null;
  catalogKind: ShipmentView["catalogKind"];
}) {
  if (props.actsAs !== "reseller" || props.next === null) {
    return null;
  }
  const note = resellerStepNote(props.next, props.catalogKind);
  if (note === null) {
    return null;
  }
  return <p className="text-footnote text-muted-foreground">{note}</p>;
}

/**
 * What cancelling means for whoever does it: the supplier hands the order back to the store. With
 * a money note, that note says whether the parcel can be re-forwarded (not once it was paid).
 */
function cancelCopy(actsAs: ShipmentOperator, supplierName: string, hasMoneyNote: boolean) {
  if (actsAs === "supplier") {
    return {
      title: "Cancelar este envio?",
      description:
        "A loja é avisada com o motivo e pode encaminhar o pedido a outro fornecedor. Depois disso, este link só mostra o histórico.",
    };
  }
  return {
    title: `Cancelar o envio de ${supplierName}?`,
    description: hasMoneyNote
      ? "O envio sai da fila do fornecedor."
      : "O envio sai da fila do fornecedor. Se o pedido continuar pago no marketplace, dá para reencaminhar depois.",
  };
}

/** The cancel dialog's state; whatever was typed as an occurrence opens as the reason. */
function useCancelShipment(update: ShipmentUpdate) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return {
    open,
    setOpen,
    reason,
    error,
    start: () => {
      setReason(update.note);
      setError(null);
      setOpen(true);
    },
    edit: (value: string) => {
      setReason(value);
      setError(null);
    },
    confirm: () => {
      if (!reason.trim()) {
        setError("Digite o motivo do cancelamento");
        return;
      }
      update.mutation.mutate(
        { status: "cancelled", note: reason },
        { onSuccess: () => setOpen(false) },
      );
    },
  };
}

/** One tap never cancels: the dialog asks for the reason the store (or supplier) will read. */
function CancelShipment({
  update,
  supplierName,
  actsAs,
  moneyNote,
}: {
  update: ShipmentUpdate;
  supplierName: string;
  actsAs: ShipmentOperator;
  moneyNote: React.ReactNode;
}) {
  const dialog = useCancelShipment(update);
  const copy = cancelCopy(actsAs, supplierName, moneyNote !== null && moneyNote !== undefined);
  return (
    <>
      <ShipmentActionHint action="cancelShipment" operator={actsAs}>
        <Button variant="destructive" disabled={update.mutation.isPending} onClick={dialog.start}>
          <ShipmentActionIcon action="cancelShipment" />
          Cancelar envio
        </Button>
      </ShipmentActionHint>
      <ConfirmDialog
        open={dialog.open}
        onOpenChange={dialog.setOpen}
        title={copy.title}
        description={copy.description}
        confirmLabel="Cancelar envio"
        pendingLabel="Cancelando…"
        cancelLabel="Voltar"
        destructive
        isPending={update.mutation.isPending}
        onConfirm={dialog.confirm}
      >
        <div className="grid gap-3">
          {moneyNote}
          <TextareaField
            id="cancel-shipment-reason"
            label="Motivo do cancelamento"
            value={dialog.reason}
            errors={[]}
            maxLength={500}
            aria-invalid={dialog.error ? true : undefined}
            onValueChange={dialog.edit}
          />
          <FormErrorAlert message={dialog.error} />
        </div>
      </ConfirmDialog>
    </>
  );
}

function useShipmentUpdate(
  shipment: ShipmentView,
  onUpdate: (input: ReturnType<typeof shipmentUpdateSchema.parse>) => Promise<unknown>,
  marketplaceDispatch: MarketplaceDispatch | null,
) {
  const fields = useDispatchFieldValues(shipment);
  const { carrier, trackingCode, trackingUrl } = fields;
  const isOpen = useIsOpen();
  // Why the marketplace gave no code when shipping; it stays under the field while it is empty.
  const [codeError, setCodeError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const readsCode = (next: FulfillmentStatus) =>
    next === "shipped" && shipment.status !== "shipped" && trackingCode.trim() === "";
  const mutation = useMutation({
    mutationFn: async (change: { status: FulfillmentStatus; note: string }) => {
      setCodeError(null);
      if (marketplaceDispatch !== null && readsCode(change.status)) {
        await marketplaceDispatch({ carrier, note: change.note });
        return;
      }
      const parsed = shipmentUpdateSchema.safeParse({
        shipmentId: shipment.id,
        status: change.status,
        ...dispatchFieldsFor(shipment.status, change.status, {
          carrier,
          trackingCode,
          trackingUrl,
        }),
        note: change.note,
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Confira os dados");
      await onUpdate(parsed.data);
    },
    onSuccess: () => {
      setNote("");
      toast.success("Envio atualizado");
    },
    onError: (error, change) => {
      if (marketplaceDispatch !== null && readsCode(change.status) && isOpen()) {
        setCodeError(errorMessage(error));
        return;
      }
      toast.error(errorMessage(error), { id: "action-error" });
    },
  });
  return {
    ...fields,
    note,
    setNote,
    mutation,
    marketplaceDispatch,
    // The code may arrive by itself (label just printed) after the refusal.
    codeError: trackingCode.trim() === "" ? codeError : null,
    setCodeError,
  };
}

/** Where the parcel stands; a parcel that must wait says what it waits for instead. */
function StatusPill({ shipment, viewer }: { shipment: ShipmentView; viewer: ShipmentOperator }) {
  const hold = shipment.preparationHold ?? null;
  const holdLabels = viewer === "supplier" ? SUPPLIER_HOLD_LABELS : PREPARATION_HOLD_LABELS;
  if (hold === "buyer_cancel_request") {
    return <TonePill tone="danger" label={holdLabels[hold]} />;
  }
  if (shipment.paymentDue === true) {
    return <TonePill tone="warning" label={RESELLER_PAYMENT_DUE_LABEL} />;
  }
  if (shipment.comingBack === true) {
    return <TonePill tone="warning" label={comingBackLabel(shipment.catalogKind)} />;
  }
  if (hold !== null) {
    return <TonePill tone="warning" label={holdLabels[hold]} />;
  }
  return (
    <TonePill
      tone={FULFILLMENT_TONES[shipment.status]}
      label={
        viewer === "supplier"
          ? supplierShipmentStatusLabel(shipment.status)
          : shipmentStatusLabel(shipment.status, shipment.catalogKind)
      }
    />
  );
}

/** Who handles the parcel and where it stands. */
/** A missed supplier time is red, as on the supplier's own list; the rest asks to keep an eye. */
const DELAY_TONES: Record<ShipmentDelay, StatusTone> = {
  accept_overdue: "danger",
  dispatch_overdue: "danger",
  delivery_overdue: "warning",
  awaiting_confirmation: "warning",
};

function ShipmentHeading({
  shipment,
  viewer,
}: {
  shipment: ShipmentView;
  viewer: ShipmentOperator;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="font-medium">
        {shipment.catalogKind === "seller" ? "Seu envio" : shipment.supplierName}
      </h3>
      <div className="flex flex-col items-start gap-1 sm:items-end">
        <StatusPill shipment={shipment} viewer={viewer} />
        {shipment.delay ? (
          <TonePill
            tone={DELAY_TONES[shipment.delay]}
            label={SHIPMENT_DELAY_LABELS[shipment.delay]}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The marketplace's date that matters now: when to dispatch, then when it should arrive. */
function ShipmentSummary({
  shipment,
  payment,
  viewer,
}: {
  shipment: ShipmentView;
  payment: React.ReactNode;
  viewer: ShipmentOperator;
}) {
  return (
    <>
      {" "}
      <ShipmentHeading shipment={shipment} viewer={viewer} />
      {payment}
      {shipment.catalogKind === "seller" ? (
        <p className="text-sm text-muted-foreground">Você prepara e envia estes itens.</p>
      ) : null}
      <ShipmentDates shipment={shipment} />
      <ul className="space-y-1 text-sm">
        {shipment.items.map((item, index) => (
          <li key={`${item.sku}-${index}`}>
            {item.quantity} × {item.title} <span className="text-muted-foreground">{item.sku}</span>
          </li>
        ))}
      </ul>
      {shipment.address ? (
        <p className="text-sm text-muted-foreground">
          {shipment.address.recipient} · {shipment.address.street}, {shipment.address.number}{" "}
          {shipment.address.complement} · {shipment.address.neighborhood} · {shipment.address.city}/
          {shipment.address.state} · CEP {shipment.address.postalCode}
        </p>
      ) : null}
      {shipment.notes ? <p className="text-sm">Instruções: {shipment.notes}</p> : null}
      {shipment.trackingCode ? (
        <p className="text-sm">
          {trackingLine(shipment.carrier, shipment.trackingCode)}{" "}
          {shipment.trackingUrl ? (
            <a
              href={shipment.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              Consultar rastreio
            </a>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

/**
 * Newest first on a rail, like the customer timeline: each step in its status color. Messages
 * live in "Mensagens do pedido", so no note shows twice.
 */
function ShipmentHistory({
  shipment,
  reader,
}: {
  shipment: ShipmentView;
  reader: ShipmentOperator;
}) {
  const { steps } = splitShipmentEvents(shipment.events, reader);
  return (
    <div className="border-t pt-4">
      <DotTimeline label="Histórico do envio">
        {shipmentTimeline(steps).map((event) => (
          <DotTimelineItem
            key={event.id}
            dotClassName={TONE_DOT_CLASSES[FULFILLMENT_TONES[event.status]]}
            date={event.createdAt}
          >
            <span className="block text-foreground">
              {shipmentStatusLabel(event.status, shipment.catalogKind)}
            </span>
            <span className="block text-muted-foreground">por {event.actor}</span>
            {event.note ? (
              <span className="block break-words text-muted-foreground">
                {historyNote(event.note)}
              </span>
            ) : null}
          </DotTimelineItem>
        ))}
      </DotTimeline>
    </div>
  );
}
