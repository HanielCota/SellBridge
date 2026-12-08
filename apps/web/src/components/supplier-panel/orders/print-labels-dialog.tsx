import { estimatePublishProgress } from "@sellbridge/shared/publish-progress";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { InfoCircleIcon } from "@/components/icons/solar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProgressWithEta } from "@/components/ui/progress-with-eta";
import type { LabelLayout } from "@/features/supplier-panel/orders/label-print-files";
import type { useBatchLabels } from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** What the supplier picked before printing. */
export interface LabelPrintChoice {
  format: LabelFormat;
  layout: LabelLayout;
}

interface Option<Value extends string> {
  value: Value;
  title: string;
  detail: string;
}

const PRINTER_OPTIONS: readonly Option<LabelFormat>[] = [
  { value: "pdf", title: "Impressora comum", detail: "Arquivo PDF, em folha A4" },
  { value: "zpl", title: "Impressora Zebra", detail: "Etiqueta térmica, arquivo ZPL" },
];

const LAYOUT_OPTIONS: readonly Option<LabelLayout>[] = [
  {
    value: "together",
    title: "Um arquivo só",
    detail: "Todas as etiquetas juntas, separadas por transportadora",
  },
  {
    value: "per_carrier",
    title: "Um arquivo por transportadora",
    detail: "Para entregar cada pilha a quem vem buscar",
  },
];

function OptionCards<Value extends string>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly Option<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "grid min-h-11 cursor-pointer grid-cols-[auto_1fr] items-start gap-x-3 gap-y-0.5 rounded-xl border px-3 py-2.5 transition-colors",
            "has-checked:border-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
          )}
        >
          <input
            type="radio"
            name={name}
            className="mt-0.5 size-4 accent-foreground"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span className="text-sm font-medium">{option.title}</span>
          <span className="col-start-2 text-footnote text-muted-foreground">{option.detail}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <Alert>
      <Icon icon={InfoCircleIcon} aria-hidden="true" />
      <AlertDescription className="text-foreground">{children}</AlertDescription>
    </Alert>
  );
}

function plural(count: number, one: string, other: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${other}`;
}

/** What printing does on Shopee, or why its orders stay out, before the supplier commits. */
function ShopeeNote({ format, shopeeCount }: { format: LabelFormat; shopeeCount: number }) {
  if (shopeeCount === 0) {
    return null;
  }
  const orders = plural(shopeeCount, "pedido da Shopee", "pedidos da Shopee");
  if (format === "zpl") {
    return (
      <Note>
        A Shopee entrega a etiqueta só em PDF: {orders} ficam de fora. Para imprimi-los, escolha a
        impressora comum.
      </Note>
    );
  }
  return (
    <Note>
      Ao imprimir, {shopeeCount === 1 ? "o" : "os"} {orders} {shopeeCount === 1 ? "fica" : "ficam"}{" "}
      como “pronto para envio” na Shopee, e o prazo para postar começa a contar.
    </Note>
  );
}

/** While printing, how many labels are done; after a failed call, why. */
function PrintProgress({ labels }: { labels: ReturnType<typeof useBatchLabels> }) {
  if (labels.isError) {
    return (
      <p className="text-subhead text-destructive" role="alert">
        {errorMessage(labels.error)}
      </p>
    );
  }
  if (labels.progress === null) {
    return null;
  }
  return (
    <ProgressWithEta
      progress={estimatePublishProgress(labels.progress)}
      label="Etiquetas geradas"
    />
  );
}

/**
 * Before a batch print: the printer, how the PDFs come out and, with Shopee orders, that printing
 * moves them on Shopee. While printing, the progress of the calls.
 */
export function PrintLabelsDialog({
  open,
  onOpenChange,
  count,
  shopeeCount,
  labels,
  onPrint,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  shopeeCount: number;
  labels: ReturnType<typeof useBatchLabels>;
  onPrint: (choice: LabelPrintChoice) => void;
}) {
  const [format, setFormat] = useState<LabelFormat>("pdf");
  const [layout, setLayout] = useState<LabelLayout>("together");
  const title = count === 1 ? "Imprimir 1 etiqueta" : `Imprimir ${count} etiquetas`;
  // Shopee prints PDF only: with only Shopee orders, the Zebra file would hold no label.
  const nothingToPrint = format === "zpl" && shopeeCount === count;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Escolha a impressora e como quer os arquivos.</DialogDescription>
        </DialogHeader>
        <OptionCards
          legend="Qual impressora você usa?"
          name="label-printer"
          options={PRINTER_OPTIONS}
          value={format}
          onChange={setFormat}
        />
        {format === "pdf" ? (
          <OptionCards
            legend="Como juntar as etiquetas?"
            name="label-layout"
            options={LAYOUT_OPTIONS}
            value={layout}
            onChange={setLayout}
          />
        ) : null}
        <ShopeeNote format={format} shopeeCount={shopeeCount} />
        <PrintProgress labels={labels} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            disabled={labels.isPending || nothingToPrint}
            onClick={() => onPrint({ format, layout })}
          >
            {labels.isPending ? "Gerando as etiquetas…" : title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
