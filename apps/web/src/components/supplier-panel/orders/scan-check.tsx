import { CheckCircleIcon, CloseCircleIcon, RefreshCircleIcon } from "@/components/icons/solar";
import { resellerLabel } from "@/features/orders/reseller-name";
import { Icon } from "@/components/icons/icon";
import { FULFILLMENT_LABELS } from "@sellbridge/shared/schemas";
import {
  SUPPLIER_SCAN_MODES,
  type SupplierScanMode,
} from "@sellbridge/shared/supplier-panel-orders-schema";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { ParcelItems, ParcelParties } from "./parcel-identity";
import { FilterTabs } from "@/components/data/filter-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { scanSupplierShipmentFn } from "@/features/supplier-panel/orders/orders.functions";
import { supplierOrdersKey } from "@/features/supplier-panel/orders/orders.queries";
import {
  scanCodeProblem,
  scanSummary,
  withRead,
  type ScanLogEntry,
  type ScannedParcel,
} from "@/features/supplier-panel/orders/scan-log";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const MODE_LABELS: Record<SupplierScanMode, string> = {
  picking: "Separação",
  dispatch: "Despacho",
};

const MODE_HINTS: Record<SupplierScanMode, string> = {
  picking: 'Separação: cada pacote lido fica "Pronto para envio".',
  dispatch: 'Despacho: cada pacote lido fica "Enviado", com o rastreio que já tem.',
};

type LogEntry = ScanLogEntry;

function LogIcon({ entry }: { entry: LogEntry }) {
  if (entry.state === "pending") {
    return (
      <Icon
        icon={RefreshCircleIcon}
        aria-hidden="true"
        className="size-5 animate-spin text-muted-foreground"
      />
    );
  }
  if (entry.state === "done") {
    return (
      <Icon
        icon={CheckCircleIcon}
        aria-hidden="true"
        className="size-5 text-emerald-600 dark:text-emerald-500"
      />
    );
  }
  return <Icon icon={CloseCircleIcon} aria-hidden="true" className="size-5 text-destructive" />;
}

function entryText(entry: LogEntry): string {
  if (entry.state === "pending") {
    return "Conferindo…";
  }
  const reads = entry.reads > 1 ? ` Lido ${entry.reads} vezes.` : "";
  return `${entry.message}${reads}`;
}

/** Every read of this visit, newest first, said aloud as it lands. */
function ScanLog({ entries }: { entries: readonly LogEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="text-subhead text-muted-foreground">
        Os pacotes lidos aparecem aqui, o mais recente primeiro.
      </p>
    );
  }
  const summary = scanSummary(entries);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium tabular-nums">
        {summary.done === 1 ? "1 conferido" : `${summary.done} conferidos`}
        {summary.failed > 0 ? (
          <span className="text-destructive">
            {" "}
            · {summary.failed === 1 ? "1 com problema" : `${summary.failed} com problema`}
          </span>
        ) : null}
      </p>
      <ol
        aria-label="Pacotes lidos"
        aria-live="polite"
        className="divide-y overflow-hidden rounded-2xl ring-1 ring-border"
      >
        {entries.map((entry) => (
          <li
            // A new id per read: the line re-enters and flashes green or red as its answer lands.
            key={`${entry.id}-${entry.state}`}
            className={cn(
              "motion-rise flex items-start gap-3 p-3",
              entry.state === "done" && "scan-flash-done",
              entry.state === "failed" && "scan-flash-failed",
            )}
          >
            <LogIcon entry={entry} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-medium break-all">{entry.code}</p>
              <p className="text-footnote text-muted-foreground">{entryText(entry)}</p>
              {entry.state === "done" && entry.parcel !== undefined ? (
                <>
                  <ParcelParties
                    reseller={resellerLabel(entry.parcel.resellerName, entry.parcel.shopName)}
                    buyerName={entry.parcel.buyerName}
                    marketplace={entry.parcel.marketplace}
                  />
                  <ParcelItems items={entry.parcel.items} />
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Gives one read of the log its answer; a new array, the old one is left as it was. */
function withEntry(
  entries: readonly LogEntry[],
  answer: { id: string; state: "done" | "failed"; message: string; parcel?: ScannedParcel },
): LogEntry[] {
  return entries.map((entry) =>
    entry.id === answer.id ? { ...answer, code: entry.code, reads: entry.reads } : entry,
  );
}

/** What a successful read says: where the parcel is now. */
function doneMessage(result: Awaited<ReturnType<typeof scanSupplierShipmentFn>>): string {
  const step = FULFILLMENT_LABELS[result.status];
  if (result.moved) {
    return `Pedido ${result.externalOrderId}: ${step}.`;
  }
  return `Pedido ${result.externalOrderId} já estava em "${step}".`;
}

/** Every read of this visit: each one is listed at once and updated when the server answers. */
function useScanLog(supplierId: string) {
  const client = useQueryClient();
  const [entries, setEntries] = useState<readonly LogEntry[]>([]);
  const read = async (typed: string, mode: SupplierScanMode) => {
    const id = crypto.randomUUID();
    setEntries((previous) => withRead(previous, { id, code: typed }));
    try {
      const result = await scanSupplierShipmentFn({ data: { supplierId, code: typed, mode } });
      setEntries((previous) =>
        withEntry(previous, {
          id,
          state: "done",
          message: doneMessage(result),
          parcel: {
            marketplace: result.marketplace,
            shopName: result.shopName,
            resellerName: result.resellerName,
            buyerName: result.buyerName,
            items: result.items,
          },
        }),
      );
    } catch (error) {
      setEntries((previous) =>
        withEntry(previous, { id, state: "failed", message: errorMessage(error) }),
      );
    }
    await client.invalidateQueries({ queryKey: supplierOrdersKey(supplierId) });
  };
  return { entries, read };
}

/** The big field the reader types into, with its button for typing by hand. */
function ScanField({
  input,
  onRead,
}: {
  input: RefObject<HTMLInputElement | null>;
  onRead: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = code.trim();
    if (typed === "") {
      return;
    }
    const found = scanCodeProblem(typed);
    setProblem(found);
    setCode("");
    if (found !== null) {
      input.current?.focus();
      return;
    }
    input.current?.focus();
    onRead(typed);
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor="scan-code">Código do pedido ou do rastreio</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="scan-code"
          ref={input}
          autoComplete="off"
          maxLength={100}
          placeholder="Leia a etiqueta ou digite e tecle Enter"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          aria-invalid={problem !== null}
          aria-describedby={problem === null ? undefined : "scan-code-problem"}
          className="h-14 text-lg"
        />
        <Button type="submit" size="lg" className="h-14">
          Conferir
        </Button>
      </div>
      <div className="min-h-5">
        {problem === null ? null : (
          <p id="scan-code-problem" role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * The barcode check: a reader types the order number or the tracking code and presses Enter,
 * and the parcel moves to the mode's step. The field takes the focus when the page opens and
 * keeps it, since reading labels is all this page is for: reads follow one another without
 * touching the screen.
 */
export function ScanCheck({ supplierId }: { supplierId: string }) {
  const [mode, setMode] = useState<SupplierScanMode>("picking");
  const log = useScanLog(supplierId);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <FilterTabs
          legend="O que a leitura faz"
          tabs={SUPPLIER_SCAN_MODES.map((value) => ({ value, label: MODE_LABELS[value] }))}
          value={mode}
          onChange={(next) => {
            setMode(next);
            input.current?.focus();
          }}
        />
        <p className="text-footnote text-muted-foreground">{MODE_HINTS[mode]}</p>
      </div>
      <ScanField input={input} onRead={(code) => void log.read(code, mode)} />
      <ScanLog entries={log.entries} />
    </div>
  );
}
