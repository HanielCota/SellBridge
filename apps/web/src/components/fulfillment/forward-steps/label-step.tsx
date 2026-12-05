import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { fetchesLabelOnOpen, type LabelMarketplace } from "@/features/fulfillment/forward-steps";
import { labelFailure } from "@/features/fulfillment/label-failure";
import { readLabelAddress } from "@/features/fulfillment/label-file";
import { fetchMarketplaceLabel } from "@/features/fulfillment/label-reader";
import type { LabelAddress } from "@/features/fulfillment/shipping-label";
import { useTabProfileLink } from "@/lib/tab-profile";
import { labelAddressOutcome } from "@/features/fulfillment/label-address-outcome";
import { LabelImportButton } from "../label-import";

const FETCH_LABELS: Record<LabelMarketplace, string> = {
  shopee: "Importar etiqueta da Shopee",
  mercado_livre: "Importar etiqueta do Mercado Livre",
  tiktok_shop: "Importar etiqueta do TikTok Shop",
};

type LabelOutcome =
  | { kind: "read"; message: string; fileUrl: string }
  | { kind: "pickup"; message: string }
  | { kind: "failed"; message: string; nextStep: string };

/**
 * The label step: the marketplace's label is fetched and read in the browser (OCR included) to
 * fill the recipient and the address. A label file the reseller already has works too.
 */
export function LabelStep({
  orderId,
  marketplace,
  addressFilled,
  lookupNote,
  onAddress,
}: {
  orderId: string;
  marketplace: LabelMarketplace;
  addressFilled: boolean;
  lookupNote: string | null;
  onAddress: (address: LabelAddress) => void;
}) {
  const withProfile = useTabProfileLink();
  const labelUrl = withProfile(`/api/pedidos/${orderId}/etiqueta`);
  const { fetchLabel, outcome } = useLabelFetch(labelUrl, marketplace, onAddress);
  useFetchOnOpen(fetchLabel.mutate, fetchesLabelOnOpen(marketplace, addressFilled));
  const hintId = useId();
  return (
    <div className="space-y-3">
      {addressFilled ? (
        <p className="rounded-2xl bg-muted p-3 text-sm">
          O endereço já está preenchido. Confira nas próximas etapas ou importe a etiqueta para
          imprimir.
        </p>
      ) : null}
      {lookupNote === null ? null : <p className="text-sm text-muted-foreground">{lookupNote}</p>}
      {marketplace === "shopee" ? <ShopeeLabelWarning id={hintId} /> : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          variant={addressFilled ? "outline" : "default"}
          className="h-auto min-h-11 w-full py-2 text-balance whitespace-normal sm:w-auto"
          disabled={fetchLabel.isPending}
          aria-describedby={marketplace === "shopee" ? hintId : undefined}
          onClick={() => fetchLabel.mutate()}
        >
          {fetchLabel.isPending ? "Importando a etiqueta…" : FETCH_LABELS[marketplace]}
        </Button>
        <LabelImportButton label="Já tenho a etiqueta: enviar arquivo" onAddress={onAddress} />
      </div>
      <LabelOutcomeNote outcome={outcome} labelUrl={labelUrl} />
    </div>
  );
}

/**
 * Written before the click: importing Shopee's label arranges the shipment there, which starts
 * its shipping deadline and can ask to schedule the pickup.
 */
function ShopeeLabelWarning({ id }: { id: string }) {
  return (
    <div
      id={id}
      className="space-y-1 rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"
    >
      <p className="font-medium">Importe a etiqueta só quando for mandar este pedido.</p>
      <p>
        Ao importar, a Shopee marca o pedido como pronto para envio e começa a contar o prazo de
        postagem. Ela também pode pedir para agendar a coleta.
      </p>
    </div>
  );
}

/** Fetches the label, reads its address and keeps what happened to tell the reseller. */
function useLabelFetch(
  labelUrl: string,
  marketplace: LabelMarketplace,
  onAddress: (address: LabelAddress) => void,
) {
  const [outcome, setOutcome] = useState<LabelOutcome | null>(null);
  useRevokedOnChange(outcome);
  const fetchLabel = useMutation({
    mutationFn: async (): Promise<LabelOutcome> => {
      const label = await fetchMarketplaceLabel(labelUrl, marketplace);
      if (label.kind === "pickup") {
        return label;
      }
      const address = await readLabelAddress(label.file);
      const read = labelAddressOutcome(address);
      if (read.filled) {
        onAddress(address);
      }
      return { kind: "read", message: read.message, fileUrl: URL.createObjectURL(label.file) };
    },
    onSuccess: setOutcome,
    onError: (error) => {
      const failure = labelFailure(error);
      setOutcome({ kind: "failed", message: failure.headline, nextStep: failure.nextStep });
    },
  });
  return { fetchLabel, outcome };
}

/** Reads the label once when the step opens, without waiting for a click (never for Shopee). */
function useFetchOnOpen(fetchLabel: () => void, wanted: boolean) {
  const fetched = useRef(false);
  useEffect(() => {
    if (fetched.current || !wanted) {
      return;
    }
    fetched.current = true;
    fetchLabel();
  }, [fetchLabel, wanted]);
}

/** The label's object URL lives while it is shown: a new outcome lets the old file go. */
function useRevokedOnChange(outcome: LabelOutcome | null) {
  useEffect(() => {
    const fileUrl = outcome?.kind === "read" ? outcome.fileUrl : null;
    return () => {
      if (fileUrl !== null) {
        URL.revokeObjectURL(fileUrl);
      }
    };
  }, [outcome]);
}

function LabelOutcomeNote({
  outcome,
  labelUrl,
}: {
  outcome: LabelOutcome | null;
  labelUrl: string;
}) {
  if (outcome === null) {
    return null;
  }
  if (outcome.kind === "read") {
    return (
      <p aria-live="polite" className="text-sm">
        {outcome.message}{" "}
        <a
          href={outcome.fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline underline-offset-4"
        >
          Ver a etiqueta para imprimir
        </a>
      </p>
    );
  }
  if (outcome.kind === "pickup") {
    return <PickupConfirmation message={outcome.message} labelUrl={labelUrl} />;
  }
  return (
    <div role="alert" className="space-y-1 rounded-2xl bg-destructive/10 p-3 text-sm">
      <p className="font-medium text-destructive">{outcome.message}</p>
      <p>{outcome.nextStep}</p>
    </div>
  );
}

/**
 * Shopee wants the pickup confirmed before it issues the label: that page opens in a new tab, as
 * from the order page, and the reseller comes back to fetch the label again.
 */
function PickupConfirmation({ message, labelUrl }: { message: string; labelUrl: string }) {
  return (
    <form
      className="space-y-2 rounded-2xl bg-muted p-3 text-sm"
      method="post"
      action={labelUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      <p aria-live="polite">{message}</p>
      <input type="hidden" name="solicitar" value="revenda" />
      <Button type="submit" variant="outline" className="w-full sm:w-auto">
        Abrir a coleta da Shopee
      </Button>
      <p className="text-xs text-muted-foreground">
        Depois de confirmar na outra aba, volte aqui e toque em Importar etiqueta da Shopee de novo.
      </p>
    </form>
  );
}
