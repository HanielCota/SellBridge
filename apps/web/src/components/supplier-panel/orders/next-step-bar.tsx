import type { SupplierOrderTab } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  type SupplierOrderRow,
  useBatchLabels,
} from "@/features/supplier-panel/orders/use-order-actions";
import {
  waitsForBatchLabel,
  waitsForSingleLabel,
} from "@/features/supplier-panel/orders/labels-to-print";
import { pickingOrder } from "@/features/supplier-panel/orders/picking-list";
import { errorMessage } from "@/lib/errors";
import type { LabelsDone } from "./batch-accept-bar";
import { type LabelPrintChoice, PrintLabelsDialog } from "./print-labels-dialog";

function plural(count: number, one: string, other: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${other}`;
}

function printLabel(count: number): string {
  return count === 1 ? "Imprimir a etiqueta" : `Imprimir as ${count} etiquetas`;
}

function PrintAllButton({
  supplierId,
  rows,
  onDone,
}: {
  supplierId: string;
  rows: readonly SupplierOrderRow[];
  onDone: LabelsDone;
}) {
  const [choosing, setChoosing] = useState(false);
  const labels = useBatchLabels(supplierId);
  const print = (choice: LabelPrintChoice) => {
    const orderNumbers = new Map(rows.map((row) => [row.id, row.externalOrderId]));
    labels.mutate(
      { shipmentIds: pickingOrder(rows), format: choice.format, renewDocument: false },
      {
        onSuccess: (report) => {
          setChoosing(false);
          onDone(report, orderNumbers, rows);
        },
        onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
      },
    );
  };
  return (
    <>
      <Button className="w-full sm:w-auto" onClick={() => setChoosing(true)}>
        {printLabel(rows.length)}
      </Button>
      <PrintLabelsDialog
        open={choosing}
        onOpenChange={setChoosing}
        count={rows.length}
        shopeeCount={rows.filter((row) => row.marketplace === "shopee" && !row.manualSale).length}
        labels={labels}
        onPrint={print}
      />
    </>
  );
}

function PrintStageText({ batch, single }: { batch: number; single: number }) {
  if (batch === 0 && single === 0) {
    return (
      <p>
        <b>Nenhuma etiqueta para imprimir nesta página.</b>{" "}
        <span className="text-muted-foreground">
          Pedido sem etiqueta do canal: toque em "Pronto" quando estiver embalado.
        </span>
      </p>
    );
  }
  return (
    <p>
      <b>{plural(batch + single, "pedido espera a etiqueta.", "pedidos esperam a etiqueta.")}</b>{" "}
      <span className="text-muted-foreground">
        Ao imprimir, passam sozinhos para "Pronto para envio".
        {single > 0 ? " TikTok Shop: uma por vez, pelo pedido." : ""}
      </span>
    </p>
  );
}

/**
 * What to do next in the stage, in one sentence, with the screen's only green button when there
 * is one click that does it: printing every Mercado Livre and Shopee label of the page. Shown on the two
 * stages the supplier works; the others have nothing to push.
 */
export function NextStepBar({
  supplierId,
  tab,
  rows,
  onLabelsDone,
}: {
  supplierId: string;
  tab: SupplierOrderTab;
  rows: readonly SupplierOrderRow[] | undefined;
  onLabelsDone: LabelsDone;
}) {
  if (rows === undefined || rows.length === 0) {
    return null;
  }
  if (tab === "accepted") {
    const batch = rows.filter(waitsForBatchLabel);
    return (
      <section
        aria-label="Próximo passo"
        className="surface-card flex flex-col gap-3 rounded-3xl bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <PrintStageText batch={batch.length} single={rows.filter(waitsForSingleLabel).length} />
        {batch.length === 0 ? null : (
          <PrintAllButton supplierId={supplierId} rows={batch} onDone={onLabelsDone} />
        )}
      </section>
    );
  }
  if (tab === "ready") {
    return (
      <section aria-label="Próximo passo" className="surface-card rounded-3xl bg-card px-5 py-4">
        <p>
          <b>{plural(rows.length, "pedido pronto espera", "pedidos prontos esperam")} a coleta.</b>{" "}
          <span className="text-muted-foreground">
            No Mercado Livre o rastreio marca o envio sozinho. Shopee e TikTok Shop: toque em
            "Despachar" e informe o rastreio.
          </span>
        </p>
      </section>
    );
  }
  return null;
}
