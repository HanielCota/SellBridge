import { FileSendIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LABEL_FILE_ACCEPT, readLabelAddress } from "@/features/fulfillment/label-file";
import type { LabelAddress } from "@/features/fulfillment/shipping-label";
import { labelAddressOutcome } from "@/features/fulfillment/label-address-outcome";
import { errorMessage } from "@/lib/errors";

/**
 * Reads the buyer's address from the shipping label the marketplace issued (PDF, photo, ZPL, TXT) and
 * fills the forward form with it. The file is read in the browser and never uploaded.
 */
export function LabelImportButton({
  onAddress,
  label = "Preencher com a etiqueta",
}: {
  onAddress: (address: LabelAddress) => void;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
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
    <>
      <Button
        variant="outline"
        type="button"
        className="h-auto min-h-11 w-full py-2 text-balance whitespace-normal sm:w-auto"
        disabled={read.isPending}
        onClick={() => input.current?.click()}
      >
        <Icon icon={FileSendIcon} aria-hidden="true" />
        {read.isPending ? "Lendo etiqueta…" : label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={LABEL_FILE_ACCEPT}
        hidden
        aria-label="Arquivo da etiqueta de envio"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so the same file can be picked again after the reseller edits the fields.
          if (input.current !== null) input.current.value = "";
          if (file === undefined) return;
          read.mutate(file);
        }}
      />
    </>
  );
}

/** The ways to fill the buyer's address: the label file, and the marketplace's own API. */
export function AddressImportBar({
  onAddress,
  marketplaceImport,
}: {
  onAddress: (address: LabelAddress) => void;
  marketplaceImport: { isPending: boolean; mutate: () => void } | null;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <LabelImportButton onAddress={onAddress} />
      {marketplaceImport === null ? null : (
        <Button
          variant="outline"
          type="button"
          disabled={marketplaceImport.isPending}
          onClick={() => marketplaceImport.mutate()}
        >
          {marketplaceImport.isPending
            ? "Buscando o endereço…"
            : "Buscar o endereço no Mercado Livre"}
        </Button>
      )}
    </div>
  );
}
