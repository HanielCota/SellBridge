import { useMutation } from "@tanstack/react-query";
import { logger } from "@sellbridge/shared/logger";
import { useId, useState } from "react";
import { InlineFormError } from "@/components/form/inline-form-error";
import { labelAddressOutcome } from "@/features/fulfillment/label-address-outcome";
import { readLabelAddress } from "@/features/fulfillment/label-file";
import { type PickedLabel, pickLabel, PLAIN_TEXT_LABEL } from "@/features/fulfillment/picked-label";
import type { LabelAddress } from "@/features/fulfillment/shipping-label";
import type { ForwardLabelSource } from "@/features/fulfillment/typed-sale-label";
import { errorMessage } from "@/lib/errors";
import { LabelImportButton } from "../label-import";
import { LabelFileButton } from "../reseller-label/label-file-button";
import { PickedLabelFile } from "../reseller-label/picked-label-file";
import type { SentLabelState } from "./use-forward-steps";

export const FORWARD_LABEL_BUTTON_ID = "forward-label-file";

export const TYPED_SALE_LABEL_QUESTIONS: Record<Exclude<ForwardLabelSource, "store">, string> = {
  required:
    "Envie a etiqueta desta venda. Ela vai junto com o pedido para o fornecedor imprimir, e o endereço se preenche sozinho.",
  per_parcel: "Use a etiqueta para preencher o endereço, ou digite nas próximas etapas.",
  own_shipping: "Use a etiqueta para preencher o endereço, ou digite nas próximas etapas.",
};

export const LABEL_PER_PARCEL =
  "Este pedido sai em mais de um pacote. Depois de enviar, inclua a etiqueta de cada fornecedor na página do pedido.";

/** The address on the label; an unreadable one only means typing it in the next steps. */
async function addressOn(file: File): Promise<LabelAddress> {
  try {
    return await readLabelAddress(file);
  } catch (error) {
    logger.warn("reseller_label.address_unread", { error });
    return {};
  }
}

interface LabelRead {
  readonly label: PickedLabel | null;
  readonly address: LabelAddress;
}

/** Checks the file and reads its address; the file must be good for the address to count. */
async function readTypedSaleLabel(file: File): Promise<LabelRead> {
  const label = await pickLabel(file);
  return { label, address: await addressOn(file) };
}

/**
 * The label step of a sale typed by hand: no store has the label, so the reseller's file goes
 * along with the order. With more than one parcel, or her own shipping, it only gives the address.
 */
export function TypedSaleLabelStep({
  sentLabel,
  onAddress,
}: {
  sentLabel: SentLabelState;
  onAddress: (address: LabelAddress) => void;
}) {
  if (sentLabel.source === "required") {
    return <RequiredLabel sentLabel={sentLabel} onAddress={onAddress} />;
  }
  return (
    <div className="space-y-3">
      {sentLabel.source === "per_parcel" ? <p className="text-sm">{LABEL_PER_PARCEL}</p> : null}
      <LabelImportButton onAddress={onAddress} />
    </div>
  );
}

function RequiredLabel({
  sentLabel,
  onAddress,
}: {
  sentLabel: SentLabelState;
  onAddress: (address: LabelAddress) => void;
}) {
  const { label, error, change } = sentLabel;
  const errorId = useId();
  const [addressNote, setAddressNote] = useState<string | null>(null);
  const read = useMutation({
    mutationFn: readTypedSaleLabel,
    onSuccess: (found) => {
      const outcome = labelAddressOutcome(found.address);
      if (outcome.filled) {
        onAddress(found.address);
      }
      setAddressNote(outcome.message);
      change(found.label, found.label === null ? PLAIN_TEXT_LABEL : null);
    },
    onError: (failure) => {
      setAddressNote(null);
      change(null, errorMessage(failure));
    },
  });
  return (
    <div className="space-y-3">
      {label === null ? (
        <p className="text-sm">
          Baixe a etiqueta no canal onde você vendeu. Pode ser PDF, foto ou arquivo da impressora
          Zebra, com até 5 MB.
        </p>
      ) : (
        <PickedLabelFile label={label} />
      )}
      <LabelFileButton
        id={FORWARD_LABEL_BUTTON_ID}
        label={label === null ? "Enviar arquivo da etiqueta" : "Trocar arquivo"}
        primary={label === null}
        pendingLabel={read.isPending ? "Lendo etiqueta…" : null}
        describedBy={error === null ? undefined : errorId}
        onFile={(file) => read.mutate(file)}
      />
      <div id={errorId}>
        <InlineFormError message={error} />
      </div>
      {addressNote === null ? null : (
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {addressNote}
        </p>
      )}
    </div>
  );
}
