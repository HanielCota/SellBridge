import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { CopyIcon, RestartIcon, SquareArrowRightUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { TonePill } from "@/components/data/tone-status";
import { Button } from "@/components/ui/button";
import {
  type PickupAddressGuide,
  type PickupAddressNoticeCopy,
  pickupAddressNoticeCopy,
  pickupDifferencesCopy,
} from "@/features/stores/pickup-address-copy";
import type { AddressPart } from "@/features/fulfillment/shop-sender-address";
import type { StoreWithActivity } from "@/features/stores/store-card-state";
import { useRecheckPickupAddress } from "@/features/stores/use-recheck-pickup-address";
import { cn } from "@/lib/utils";

const NOTICE_TONES = {
  success: "bg-emerald-500/[0.06] ring-emerald-500/25",
  warning: "bg-amber-500/[0.07] ring-amber-500/30",
  muted: "bg-foreground/[0.03] ring-border",
} as const;

/** How long the copy button says "Copiado" before it reads "Copiar" again. */
const COPIED_FEEDBACK_MILLISECONDS = 2000;

function SupplierAddress({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl bg-background p-3 ring-1 ring-border">
      <p className="text-sm leading-relaxed">
        <span className="block text-footnote text-muted-foreground">Endereço do fornecedor</span>
        {lines.map((line) => (
          <span key={line} className="block font-medium select-all">
            {line}
          </span>
        ))}
      </p>
      <CopyAddressButton lines={lines} />
    </div>
  );
}

function CopyAddressButton({ lines }: { lines: readonly string[] }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), COPIED_FEEDBACK_MILLISECONDS);
    } catch {
      toast.error("Não deu para copiar. Selecione o endereço e copie à mão.");
    }
  };
  return (
    <Button type="button" variant="outline" className="min-h-11 bg-background" onClick={copy}>
      <Icon icon={CopyIcon} weight="bold" aria-hidden="true" />
      {copied ? "Copiado" : "Copiar"}
    </Button>
  );
}

function GuideStep({
  number,
  title,
  last = false,
  children,
}: {
  number: number;
  title: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {last ? null : (
        <span aria-hidden="true" className="absolute top-7 bottom-1 left-3 w-px bg-amber-500/30" />
      )}
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-500 text-footnote font-semibold text-white"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="pt-0.5 text-sm font-semibold">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** Checks the store again and, when its address is almost right, says what to correct. */
function ConfirmStep({
  title,
  actionLabel,
  storeId,
}: {
  title: string;
  actionLabel: string | null;
  storeId: string;
}) {
  const recheck = useRecheckPickupAddress();
  const [differences, setDifferences] = useState<readonly AddressPart[]>([]);
  const toCorrect = pickupDifferencesCopy(differences);
  const checkAgain = () =>
    recheck.mutate(storeId, {
      // Null: the store was not read again, so what was off before still stands.
      onSuccess: (answer) => setDifferences((shown) => answer.differences ?? shown),
    });
  return (
    <GuideStep number={3} title={title} last>
      <Button
        type="button"
        className="h-auto min-h-11 w-full whitespace-normal"
        disabled={recheck.isPending}
        onClick={checkAgain}
      >
        <Icon icon={RestartIcon} weight="bold" aria-hidden="true" />
        {recheck.isPending ? "Conferindo…" : actionLabel}
      </Button>
      <div aria-live="polite">
        {toCorrect === null ? null : (
          <p className="text-sm leading-relaxed font-medium">{toCorrect}</p>
        )}
      </div>
    </GuideStep>
  );
}

function Guide({
  guide,
  copy,
  storeId,
}: {
  guide: PickupAddressGuide;
  copy: PickupAddressNoticeCopy;
  storeId: string;
}) {
  return (
    <ol>
      <GuideStep number={1} title={guide.addressStep}>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {copy.addressLines.map((line) => (
            <span key={line} className="block select-all">
              {line}
            </span>
          ))}
        </p>
        <CopyAddressButton lines={copy.addressLines} />
      </GuideStep>
      <GuideStep number={2} title={guide.linkStep}>
        {copy.link === null ? null : (
          <a
            href={copy.link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-4 hover:decoration-2"
          >
            {copy.link.label}
            <Icon icon={SquareArrowRightUpIcon} weight="bold" aria-hidden="true" />
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        )}
      </GuideStep>
      <ConfirmStep title={guide.confirmStep} actionLabel={copy.actionLabel} storeId={storeId} />
    </ol>
  );
}

function Steps({ steps }: { steps: readonly string[] }) {
  if (steps.length === 0) {
    return null;
  }
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Como arrumar</p>
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3 text-sm leading-relaxed">
            <span
              aria-hidden="true"
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-footnote font-semibold ring-1 ring-border"
            >
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Actions({ copy, storeId }: { copy: PickupAddressNoticeCopy; storeId: string }) {
  const recheck = useRecheckPickupAddress();
  if (copy.actionLabel === null) {
    return copy.tone === "muted" ? (
      <Link
        to="/suporte"
        className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        Falar com o suporte
      </Link>
    ) : null;
  }
  return (
    <div className="grid gap-2">
      {copy.link === null ? null : (
        <Button asChild variant="outline" className="h-auto min-h-11 w-full whitespace-normal">
          <a href={copy.link.href} target="_blank" rel="noopener noreferrer">
            {copy.link.label}
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        </Button>
      )}
      <Button
        type="button"
        variant={copy.tone === "warning" ? "default" : "outline"}
        className="h-auto min-h-11 w-full whitespace-normal"
        disabled={recheck.isPending}
        onClick={() => recheck.mutate(storeId)}
      >
        <Icon icon={RestartIcon} weight="bold" aria-hidden="true" />
        {recheck.isPending ? "Conferindo…" : copy.actionLabel}
      </Button>
    </div>
  );
}

/**
 * Under a Shopee or Mercado Livre store: whether the carrier picks up at and returns to the
 * supplier's address, and when it does not, the address to copy and the steps to fix it.
 */
export function StorePickupAddressNotice({ store }: { store: StoreWithActivity }) {
  // Read once per mount: "this week" does not need to move while the page is open.
  const [now] = useState(() => new Date());
  const check = store.pickupAddress;
  if (store.status !== "connected" || check === null) {
    return null;
  }
  const copy = pickupAddressNoticeCopy(check, store.marketplace, now);
  if (copy === null) {
    return null;
  }
  return (
    <section
      aria-label={`Endereço de coleta e devolução de ${store.shopName}`}
      className={cn("space-y-3 rounded-2xl p-4 ring-1 ring-inset", NOTICE_TONES[copy.tone])}
    >
      <TonePill tone={copy.tone} label={copy.label} />
      {copy.paragraphs.map((paragraph) => (
        <p key={paragraph} className="text-sm leading-relaxed">
          {paragraph}
        </p>
      ))}
      {copy.guide === null ? (
        <>
          <SupplierAddress lines={copy.addressLines} />
          <Steps steps={copy.steps} />
          <Actions copy={copy} storeId={store.id} />
        </>
      ) : (
        <Guide guide={copy.guide} copy={copy} storeId={store.id} />
      )}
    </section>
  );
}
