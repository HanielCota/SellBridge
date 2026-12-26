import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { readLabelAddress } from "@/features/fulfillment/label-file";
import type { LabelAddress } from "@/features/fulfillment/shipping-label";
import { labelAddressOutcome } from "@/features/fulfillment/label-address-outcome";
import { errorMessage } from "@/lib/errors";
import { LabelFileButton } from "./reseller-label/label-file-button";

/**
 * Reads the buyer's address from the shipping label the marketplace issued (PDF, photo, ZPL, TXT) and
 * fills the forward form with it. This button only reads the file, in the browser: it sends nothing.
 */
export function LabelImportButton({
  onAddress,
  label = "Preencher com a etiqueta",
}: {
  onAddress: (address: LabelAddress) => void;
  label?: string;
}) {
  const read = useMutation({
    mutationFn: readLabelAddress,
    onSuccess: (address) => {
      const outcome = labelAddressOutcome(address);
      if (outcome.filled) {
        onAddress(address);
      }
      if (outcome.complete) {
        toast.success(outcome.message);
        return;
      }
      toast.warning(outcome.message);
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return (
    <LabelFileButton
      label={label}
      pendingLabel={read.isPending ? "Lendo etiqueta…" : null}
      onFile={(file) => read.mutate(file)}
    />
  );
}
