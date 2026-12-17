import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { fetchesLabelOnOpen, type LabelMarketplace } from "@/features/fulfillment/forward-steps";
import { labelFailure } from "@/features/fulfillment/label-failure";
import { readLabelAddress } from "@/features/fulfillment/label-file";
import { fetchMarketplaceLabel } from "@/features/fulfillment/label-reader";
import type { LabelAddress } from "@/features/fulfillment/shipping-label";
import { useTabProfileLink } from "@/lib/tab-profile";
import { RefreshCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { LABEL_MARKETPLACE_SUBJECTS, nextLabelWait } from "@/features/fulfillment/label-wait";
import { labelAddressOutcome } from "@/features/fulfillment/label-address-outcome";
import { LabelImportButton } from "../label-import";
import { SUPPLIER_MAKES_LABEL_MESSAGE } from "@/features/fulfillment/shopee-label-maker";

const FETCH_LABELS: Record<LabelMarketplace, string> = {
  shopee: "Importar etiqueta da Shopee",
  mercado_livre: "Importar etiqueta do Mercado Livre",
  tiktok_shop: "Importar etiqueta do TikTok Shop",
};

/**
 * A new round of checks (the reseller's click), the next automatic check of a waiting label, or
 * a new round that asks Shopee for a new label document.
 */
type LabelFetchMode = "start" | "continue" | "renew";

type LabelOutcome =
  | { kind: "read"; message: string; fileUrl: string }
  | { kind: "pickup"; message: string }
  | { kind: "waiting"; checks: number }
  | { kind: "slow" }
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
  supplierMakesLabel = false,
}: {
  orderId: string;
  marketplace: LabelMarketplace;
  addressFilled: boolean;
  lookupNote: string | null;
  onAddress: (address: LabelAddress) => void;
  /** A supplier ships this Shopee order: the label is issued in its panel, not here. */
  supplierMakesLabel?: boolean;
}) {
  const withProfile = useTabProfileLink();
  const labelUrl = withProfile(`/api/pedidos/${orderId}/etiqueta`);
  const { fetchLabel, outcome } = useLabelFetch(labelUrl, marketplace, onAddress);
  const { mutate } = fetchLabel;
  const startFetch = useCallback(() => mutate("start"), [mutate]);
  const continueFetch = useCallback(() => mutate("continue"), [mutate]);
  useFetchOnOpen(startFetch, fetchesLabelOnOpen(marketplace, addressFilled));
  useRetryWhileWaiting(outcome, continueFetch);
  const hintId = useId();
  return (
    <div className="space-y-3">
      <LabelStepNotes
        addressFilled={addressFilled}
        lookupNote={lookupNote}
        supplierMakesLabel={supplierMakesLabel}
        shopeeWarningId={marketplace === "shopee" ? hintId : null}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {supplierMakesLabel ? null : (
          <Button
            type="button"
            variant={addressFilled ? "outline" : "default"}
            className="h-auto min-h-11 w-full py-2 text-balance whitespace-normal sm:w-auto"
            disabled={fetchLabel.isPending}
            aria-describedby={marketplace === "shopee" ? hintId : undefined}
            onClick={startFetch}
          >
            {fetchLabel.isPending ? "Importando a etiqueta…" : FETCH_LABELS[marketplace]}
          </Button>
        )}
        <LabelImportButton label="Já tenho a etiqueta: enviar arquivo" onAddress={onAddress} />
      </div>
      <LabelOutcomeNote
        outcome={outcome}
        labelUrl={labelUrl}
        marketplace={marketplace}
        renew={{ ask: () => mutate("renew"), pending: fetchLabel.isPending }}
      />
    </div>
  );
}

/** What the reseller reads above the label buttons. */
function LabelStepNotes({
  addressFilled,
  lookupNote,
  supplierMakesLabel,
  shopeeWarningId,
}: {
  addressFilled: boolean;
  lookupNote: string | null;
  supplierMakesLabel: boolean;
  shopeeWarningId: string | null;
}) {
  return (
    <>
      {addressFilled ? (
        <p className="rounded-2xl bg-muted p-3 text-sm">
          {supplierMakesLabel
            ? "O endereço já está preenchido. Confira nas próximas etapas."
            : "O endereço já está preenchido. Confira nas próximas etapas ou importe a etiqueta para imprimir."}
        </p>
      ) : null}
      {lookupNote === null ? null : <p className="text-sm text-muted-foreground">{lookupNote}</p>}
      {supplierMakesLabel ? (
        <p className="rounded-2xl bg-muted p-3 text-sm">{SUPPLIER_MAKES_LABEL_MESSAGE}</p>
      ) : null}
      {shopeeWarningId === null || supplierMakesLabel ? null : (
        <ShopeeLabelWarning id={shopeeWarningId} />
      )}
    </>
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
  const waitChecks = useRef(0);
  useRevokedOnChange(outcome);
  const fetchLabel = useMutation({
    mutationFn: async (mode: LabelFetchMode): Promise<LabelOutcome> => {
      if (mode !== "continue") {
        waitChecks.current = 0;
      }
      const label = await fetchMarketplaceLabel(labelUrl, marketplace, {
        attempt: waitChecks.current + 1,
        renew: mode === "renew",
      });
      if (label.kind === "waiting") {
        waitChecks.current += 1;
        const wait = nextLabelWait(waitChecks.current);
        return wait.kind === "slow"
          ? { kind: "slow" }
          : { kind: "waiting", checks: waitChecks.current };
      }
      waitChecks.current = 0;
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
      waitChecks.current = 0;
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

/**
 * While the marketplace is still preparing the label, the window asks again by itself; a click or
 * a new answer replaces the pending check.
 */
function useRetryWhileWaiting(outcome: LabelOutcome | null, fetchLabel: () => void) {
  useEffect(() => {
    const wait = outcome?.kind === "waiting" ? nextLabelWait(outcome.checks) : null;
    const timer = wait?.kind === "retry" ? setTimeout(fetchLabel, wait.delayInMs) : null;
    return () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [outcome, fetchLabel]);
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

interface LabelRenewal {
  readonly ask: () => void;
  readonly pending: boolean;
}

function LabelOutcomeNote({
  outcome,
  labelUrl,
  marketplace,
  renew,
}: {
  outcome: LabelOutcome | null;
  labelUrl: string;
  marketplace: LabelMarketplace;
  renew: LabelRenewal;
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
  if (outcome.kind === "waiting") {
    return <LabelWaiting marketplace={marketplace} />;
  }
  if (outcome.kind === "slow") {
    return marketplace === "shopee" ? (
      <ShopeeLabelSlow renew={renew} />
    ) : (
      <LabelSlow marketplace={marketplace} />
    );
  }
  return (
    <div role="alert" className="space-y-1 rounded-2xl bg-destructive/10 p-3 text-sm">
      <p className="font-medium text-red-800 dark:text-red-300">{outcome.message}</p>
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

/** A normal wait, not an error: no alarm color, and nothing for the reseller to do. */
function LabelWaiting({ marketplace }: { marketplace: LabelMarketplace }) {
  return (
    <output className="flex gap-3 rounded-2xl bg-muted p-3 text-sm">
      <Icon
        icon={RefreshCircleIcon}
        className="mt-0.5 size-5 shrink-0 text-primary motion-safe:animate-spin"
        aria-hidden="true"
      />
      <div className="space-y-1">
        <p className="font-medium">Sua etiqueta está quase pronta</p>
        <p>
          {LABEL_MARKETPLACE_SUBJECTS[marketplace]} está terminando de montar a etiqueta. Esta
          janela confere de novo sozinha a cada 30 segundos: pode esperar aqui.
        </p>
      </div>
    </output>
  );
}

/** After 10 minutes of waiting the window stops asking and offers the other ways forward. */
function LabelSlow({ marketplace }: { marketplace: LabelMarketplace }) {
  return (
    <output className="block space-y-1 rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <p className="font-medium">
        {LABEL_MARKETPLACE_SUBJECTS[marketplace]} está demorando mais que o normal
      </p>
      <p>
        Toque em {FETCH_LABELS[marketplace]} de novo daqui a meia hora. Se não quiser esperar, envie
        o arquivo da etiqueta ou toque em Continuar sem a etiqueta e digite o endereço.
      </p>
    </output>
  );
}

/**
 * After 10 minutes Shopee may never finish that label: the reseller asks for a new one, and
 * support was already told (the route reports the last check to Problemas).
 */
function ShopeeLabelSlow({ renew }: { renew: LabelRenewal }) {
  return (
    <div className="space-y-2 rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <output className="block space-y-1">
        <p className="font-medium">A Shopee está demorando mais que o normal</p>
        <p>
          Conferimos por 10 minutos e a etiqueta ainda não saiu. O suporte do SellBridge já foi
          avisado. Gere a etiqueta de novo: a Shopee faz uma nova, e esta janela volta a conferir
          sozinha.
        </p>
      </output>
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-full sm:w-auto"
        disabled={renew.pending}
        onClick={renew.ask}
      >
        {renew.pending ? "Gerando a etiqueta…" : "Gerar a etiqueta de novo"}
      </Button>
      <p>
        Se ainda assim não sair, envie o arquivo da etiqueta ou toque em Continuar sem a etiqueta e
        digite o endereço.
      </p>
    </div>
  );
}
