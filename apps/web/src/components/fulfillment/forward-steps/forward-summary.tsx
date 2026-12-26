import type { ReactNode } from "react";
import type { DeliveryAddress } from "@sellbridge/shared/schemas";
import { Button } from "@/components/ui/button";
import { addressLines, type ForwardStepId } from "@/features/fulfillment/forward-steps";

interface SummaryItem {
  id: string;
  quantity: number;
  title: string;
}

/** What goes to the supplier, part by part, each with the way back to its step. */
export function ForwardSummary({
  address,
  items,
  labelFileName,
  onEdit,
}: {
  address: DeliveryAddress;
  items: readonly SummaryItem[];
  /** The label file that goes along with a sale typed by hand; null when none does. */
  labelFileName: string | null;
  onEdit: (step: ForwardStepId) => void;
}) {
  return (
    <dl className="divide-y rounded-2xl bg-muted text-sm">
      {labelFileName === null ? null : (
        <SummaryRow label="Etiqueta que vai junto" onEdit={() => onEdit("label")}>
          {labelFileName}
        </SummaryRow>
      )}
      <SummaryRow label="Destinatário" onEdit={() => onEdit("recipient")}>
        {address.recipient}
      </SummaryRow>
      <SummaryRow label="Endereço" onEdit={() => onEdit("address")}>
        {addressLines(address).map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
      </SummaryRow>
      <SummaryRow label="Produtos" onEdit={() => onEdit("items")}>
        {items.map((item) => (
          <span key={item.id} className="block">
            {item.quantity} × {item.title}
          </span>
        ))}
      </SummaryRow>
    </dl>
  );
}

function SummaryRow({
  label,
  onEdit,
  children,
}: {
  label: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 p-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <dt className="text-footnote text-muted-foreground">{label}</dt>
        <dd className="font-medium break-words">{children}</dd>
      </div>
      <Button
        type="button"
        variant="ghost"
        className="shrink-0"
        aria-label={`Alterar ${label.toLowerCase()}`}
        onClick={onEdit}
      >
        Alterar
      </Button>
    </div>
  );
}
