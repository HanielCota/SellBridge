import type { FulfillmentStatus, LabelFormat } from "@sellbridge/shared/schemas";
import { LABEL_STATUSES } from "@sellbridge/shared/supplier-order-labels";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { InlineFormError } from "@/components/form/inline-form-error";
import { Button } from "@/components/ui/button";
import { changeResellerLabelFn } from "@/features/fulfillment/fulfillment.functions";
import { SENT_LABEL_PARAM } from "@/features/fulfillment/label-request-fields";
import { type PickedLabel, pickLabel, PLAIN_TEXT_LABEL } from "@/features/fulfillment/picked-label";
import { isShippingBlocked } from "@/features/fulfillment/shipping-block";
import { fileToBase64 } from "@/features/supplier-panel/import/import-file";
import { errorMessage } from "@/lib/errors";
import { useTabProfileLink } from "@/lib/tab-profile";
import { LabelFileButton } from "./label-file-button";
import { PickedLabelFile } from "./picked-label-file";

interface LabelParcel {
  readonly id: string;
  readonly status: FulfillmentStatus;
  readonly supplierName: string;
  readonly labelPrintCount: number;
  readonly resellerLabelFormat: LabelFormat | null;
}

/**
 * On a parcel of a sale typed by hand: whether the supplier has the label file, with the way to
 * add or change it while the parcel has not left.
 */
export function ResellerLabelCard({
  orderId,
  orderStatus,
  parcel,
  onChanged,
}: {
  orderId: string;
  orderStatus: string;
  parcel: LabelParcel;
  onChanged: () => Promise<void>;
}) {
  const openStatuses: readonly FulfillmentStatus[] = LABEL_STATUSES;
  const canChange = openStatuses.includes(parcel.status) && !isShippingBlocked(orderStatus);
  const sent = parcel.resellerLabelFormat !== null;
  if (!sent && !canChange) {
    return null;
  }
  return (
    <section className="w-full space-y-3 rounded-2xl border p-4 text-sm" aria-label="Etiqueta">
      <div className="space-y-1">
        <h4 className="font-medium">
          {sent ? "Etiqueta enviada ao fornecedor" : "Falta a etiqueta deste pacote"}
        </h4>
        <p className="text-muted-foreground">{labelSituation(parcel)}</p>
      </div>
      <div className="flex flex-col gap-3">
        {sent ? <SentLabelLink orderId={orderId} parcel={parcel} /> : null}
        {canChange ? <LabelChange orderId={orderId} parcel={parcel} onChanged={onChanged} /> : null}
      </div>
    </section>
  );
}

function labelSituation(parcel: LabelParcel): string {
  if (parcel.resellerLabelFormat === null) {
    return `Sem ela, ${parcel.supplierName} não consegue postar. Baixe a etiqueta no canal de venda e envie aqui.`;
  }
  return parcel.labelPrintCount > 0
    ? `${parcel.supplierName} já imprimiu a etiqueta.`
    : `${parcel.supplierName} ainda não imprimiu a etiqueta.`;
}

function SentLabelLink({ orderId, parcel }: { orderId: string; parcel: LabelParcel }) {
  const withProfile = useTabProfileLink();
  return (
    <a
      href={withProfile(`/api/pedidos/${orderId}/etiqueta?${SENT_LABEL_PARAM}=${parcel.id}`)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center self-start font-medium underline underline-offset-4"
    >
      {parcel.resellerLabelFormat === "zpl"
        ? "Baixar a etiqueta enviada"
        : "Ver a etiqueta enviada"}
    </a>
  );
}

/** Choose the file, look at it, then send: the wrong label would go to another buyer. */
function LabelChange({
  orderId,
  parcel,
  onChanged,
}: {
  orderId: string;
  parcel: LabelParcel;
  onChanged: () => Promise<void>;
}) {
  const [picked, setPicked] = useState<PickedLabel | null>(null);
  const errorId = useId();
  const pick = useMutation({
    mutationFn: pickLabel,
    onMutate: () => setPicked(null),
    onSuccess: setPicked,
  });
  const send = useSendLabel({ orderId, shipmentId: parcel.id }, async () => {
    setPicked(null);
    await onChanged();
  });
  const sent = parcel.resellerLabelFormat !== null;
  const problem = pickProblem(pick) ?? (send.isError ? errorMessage(send.error) : null);
  return (
    <>
      {picked === null ? null : <PickedLabelFile label={picked} />}
      {picked !== null && parcel.labelPrintCount > 0 ? (
        <p>O fornecedor já imprimiu a etiqueta antiga. Ele recebe um aviso para imprimir a nova.</p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {picked === null ? null : (
          <Button
            type="button"
            className="h-auto min-h-11 w-full py-2 whitespace-normal sm:w-auto"
            disabled={send.isPending}
            onClick={() => send.mutate(picked)}
          >
            {send.isPending ? "Enviando…" : "Enviar ao fornecedor"}
          </Button>
        )}
        <LabelFileButton
          label={fileButtonText(sent, picked !== null)}
          primary={!sent && picked === null}
          pendingLabel={pick.isPending ? "Abrindo arquivo…" : null}
          describedBy={problem === null ? undefined : errorId}
          onFile={(file) => {
            send.reset();
            pick.mutate(file);
          }}
        />
      </div>
      <div id={errorId}>
        <InlineFormError message={problem} />
      </div>
    </>
  );
}

function useSendLabel(
  target: { orderId: string; shipmentId: string },
  onSent: () => Promise<void>,
) {
  return useMutation({
    mutationFn: async (label: PickedLabel) =>
      changeResellerLabelFn({ data: { ...target, labelBase64: await fileToBase64(label.file) } }),
    onSuccess: async () => {
      toast.success("Etiqueta enviada ao fornecedor");
      await onSent();
    },
  });
}

function pickProblem(pick: {
  isError: boolean;
  error: unknown;
  data: PickedLabel | null | undefined;
}): string | null {
  if (pick.isError) {
    return errorMessage(pick.error);
  }
  return pick.data === null ? PLAIN_TEXT_LABEL : null;
}

function fileButtonText(sent: boolean, picked: boolean): string {
  if (picked) {
    return "Escolher outro arquivo";
  }
  return sent ? "Trocar a etiqueta" : "Enviar arquivo da etiqueta";
}
