import { Icon } from "@/components/icons/icon";
import { CheckIcon, ClockCircleIcon, CopyIcon, RefreshCircleIcon } from "@/components/icons/solar";
import { formatCents } from "@sellbridge/shared/money";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PixCharge } from "@/features/supplier-payments/supplier-checkout";
import { copyToClipboard } from "@/lib/clipboard";
import { formatDeadline } from "@/lib/relative-time";

const COPIED_FEEDBACK_IN_MS = 3000;

function useCopiedFeedback() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy(text: string) {
    const isCopied = await copyToClipboard(text);
    if (!isCopied) {
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_FEEDBACK_IN_MS);
  }
  return { copied, copy };
}

/** "Vale até hoje às 23:59": the code stops working after this. */
export function pixDeadlineText(validUntil: string | null, now: Date = new Date()): string | null {
  if (validUntil === null) {
    return null;
  }
  const date = new Date(validUntil);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return `Vale até ${formatDeadline(date, now)}`;
}

/** The main action on a phone: paste the code in the bank app, since the QR code is on this screen. */
function PixCopyCode({ copyCode }: { copyCode: string }) {
  const { copied, copy } = useCopiedFeedback();
  return (
    <div className="grid gap-2">
      <Button size="lg" className="w-full" onClick={() => void copy(copyCode)}>
        <Icon icon={copied ? CheckIcon : CopyIcon} aria-hidden="true" />
        {copied ? "Código copiado" : "Copiar código Pix"}
      </Button>
      <p className="truncate rounded-lg bg-muted px-3 py-2 font-mono text-xs text-muted-foreground">
        {copyCode}
      </p>
    </div>
  );
}

/**
 * The reseller pays by Pix without leaving SellBridge: QR code for another phone, the code to
 * paste in the bank app on the same phone. The parent closes it once the payment is confirmed.
 */
export function PixPaymentDialog({
  open,
  onOpenChange,
  amountCents,
  payeeLine,
  pix,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  amountCents: number;
  /** Who gets the money and for what, e.g. "Cestaria · Pedido 2000123". */
  payeeLine: string;
  pix: PixCharge;
}) {
  const deadline = pixDeadlineText(pix.validUntil);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5">
        <DialogHeader>
          <DialogTitle>Pagar com Pix</DialogTitle>
          <DialogDescription>
            <strong className="block text-2xl font-semibold text-foreground">
              {formatCents(amountCents)}
            </strong>
            {payeeLine}
          </DialogDescription>
        </DialogHeader>
        <img
          src={`data:image/png;base64,${pix.qrCodePngBase64}`}
          alt={`QR code do Pix de ${formatCents(amountCents)}`}
          width={208}
          height={208}
          className="mx-auto size-52 rounded-xl bg-white p-2"
        />
        <ol className="grid list-decimal gap-1 pl-5 text-sm">
          <li>Abra o app do seu banco e escolha Pix.</li>
          <li>Leia o QR code com a câmera ou cole o código copiado.</li>
        </ol>
        <PixCopyCode copyCode={pix.copyCode} />
        {deadline === null ? null : (
          <p className="flex items-center gap-2 text-sm">
            <Icon icon={ClockCircleIcon} aria-hidden="true" className="size-4 flex-none" />
            {deadline}
          </p>
        )}
        <output className="flex items-start gap-2 text-sm text-muted-foreground">
          <Icon
            icon={RefreshCircleIcon}
            aria-hidden="true"
            className="mt-0.5 size-4 flex-none animate-spin motion-reduce:animate-none"
          />
          Esperando o pagamento. Esta janela fecha sozinha quando o Pix cair. Se fechar antes, o
          pedido mostra "Pago" assim que o Pix cair.
        </output>
      </DialogContent>
    </Dialog>
  );
}
