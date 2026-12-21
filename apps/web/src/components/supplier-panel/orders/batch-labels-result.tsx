import { Icon } from "@/components/icons/icon";
import { CheckCircleIcon, CloseCircleIcon } from "@/components/icons/solar";
import { logger } from "@sellbridge/shared/logger";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type {
  BatchLabelsReport,
  LabelFile,
  LabelItemResult,
} from "@/features/supplier-panel/orders/batch-labels";
import {
  type PdfGroup,
  pdfGroup,
  stillPreparingShipments,
} from "@/features/supplier-panel/orders/label-print-files";
import { mergeLabelPdfs } from "@/features/supplier-panel/orders/merge-label-pdfs";
import { readPdfPageText } from "@/features/supplier-panel/orders/pdf-page-text";
import { type PickingParcel, pickingList } from "@/features/supplier-panel/orders/picking-list";
import { loadProductPhotos } from "@/features/supplier-panel/orders/product-photos";
import { useBatchLabels } from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";
import { LabelPdfControl, type PdfState } from "./label-pdf-control";

/** One store's ZPL as a local link to save. */
function zplUrl(file: LabelFile): string {
  const bytes = Uint8Array.from(atob(file.contentBase64), (character) => character.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: "text/plain" }));
}

/** "etiquetas-zebra-loja-centro.txt": the store in the name, so two downloads never mix up. */
export function zplFileName(storeName: string): string {
  const slug = storeName
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "etiquetas-zebra.txt" : `etiquetas-zebra-${slug}.txt`;
}

// Long enough for the browser to read the file: a link revoked while it saves cancels the download.
const DOWNLOAD_URL_LIFETIME_IN_MS = 60_000;

/** Saves the ZPL from a link made at the click, so a redraw of the result never cancels it. */
function downloadZpl(file: LabelFile): void {
  const url = zplUrl(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = zplFileName(file.storeName);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_IN_MS);
}

function ZplFileButton({ file }: { file: LabelFile }) {
  return (
    <Button size="sm" onClick={() => downloadZpl(file)}>
      Baixar etiquetas Zebra · {file.storeName} ({file.labelCount})
    </Button>
  );
}

/** "etiquetas-12-pedidos.pdf": the count in the name, so two batches of a day never mix up. */
export function labelPdfFileName(labelCount: number, renewed: boolean): string {
  const what = labelCount === 1 ? "1-pedido" : `${labelCount}-pedidos`;
  return renewed ? `etiquetas-geradas-de-novo-${what}.pdf` : `etiquetas-${what}.pdf`;
}

function saveFile(url: string, fileName: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
}

/**
 * The round's labels as one A4 PDF, built in the browser (picking list first, then each label on
 * its own sheet) and saved as soon as it is ready, without a click. The link stays to save it
 * again, and is freed when the result closes.
 */
function useLabelPdf(input: {
  group: PdfGroup;
  parcels: readonly PickingParcel[];
  fileName: string;
}): PdfState {
  const [state, setState] = useState<PdfState>({ kind: "building" });
  const { group, parcels, fileName } = input;
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    const build = async () => {
      try {
        const picking = pickingList(parcels);
        const photos = await loadProductPhotos(picking.lines.map((line) => line.imageUrl));
        const bytes = await mergeLabelPdfs({
          files: group.files,
          picking,
          photos,
          readPageText: readPdfPageText,
        });
        if (cancelled) {
          return;
        }
        url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setState({ kind: "ready", url });
        saveFile(url, fileName);
      } catch (error) {
        // A file the browser cannot read is the one thing that fails here: the supplier is told.
        logger.warn("supplier_labels.pdf_build_failed", { error });
        if (cancelled) {
          return;
        }
        setState({ kind: "failed" });
      }
    };
    void build();
    return () => {
      cancelled = true;
      if (url !== null) {
        URL.revokeObjectURL(url);
      }
    };
  }, [group, parcels, fileName]);
  return state;
}

interface PdfFileInput {
  group: PdfGroup;
  parcels: readonly PickingParcel[];
  fileName: string;
}

function PdfFileAttempt({ input, onRetry }: { input: PdfFileInput; onRetry: () => void }) {
  const state = useLabelPdf(input);
  return (
    <LabelPdfControl
      state={state}
      onSave={() => {
        if (state.kind === "ready") {
          saveFile(state.url, input.fileName);
        }
      }}
      onRetry={onRetry}
    />
  );
}

/** The round's PDF; trying again builds it from the start, as a new attempt. */
function PdfFileButton({
  group,
  parcels,
  renewed,
}: {
  group: PdfGroup;
  parcels: readonly PickingParcel[];
  renewed: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [input] = useState(() => ({
    group,
    parcels,
    fileName: labelPdfFileName(group.labelCount, renewed),
  }));
  return (
    <PdfFileAttempt key={attempt} input={input} onRetry={() => setAttempt((count) => count + 1)} />
  );
}

/** The round's printed parcels, the ones its labels are of, in the order they were printed. */
function printedParcels(
  round: BatchLabelsReport,
  parcels: ReadonlyMap<string, PickingParcel>,
): PickingParcel[] {
  return round.results.flatMap((result) => {
    const parcel = result.printed ? parcels.get(result.shipmentId) : undefined;
    return parcel === undefined ? [] : [parcel];
  });
}

/** One round's files: the PDF saved on its own, the ZPLs to save, with how to print the ZPL. */
function LabelFiles({
  round,
  parcels,
  renewed,
}: {
  round: BatchLabelsReport;
  parcels: ReadonlyMap<string, PickingParcel>;
  renewed: boolean;
}) {
  const { files } = round;
  // The round never changes: its file is built once, so it is saved once.
  const [group] = useState(() => pdfGroup(files));
  const [printed] = useState(() => printedParcels(round, parcels));
  const zplFiles = files.filter((file) => file.format === "zpl");
  if (files.length === 0) {
    return null;
  }
  return (
    <>
      {group === null ? null : (
        <p>
          O arquivo baixa sozinho com a lista de separação, seguida das etiquetas agrupadas por
          transportadora.
        </p>
      )}
      <ul className="flex flex-wrap gap-2">
        {group === null ? null : (
          <li>
            <PdfFileButton group={group} parcels={printed} renewed={renewed} />
          </li>
        )}
        {/* One file per store, in a fixed order: the position keeps two equal names apart. */}
        {zplFiles.map((file, position) => (
          <li key={`${position}-${file.storeName}`}>
            <ZplFileButton file={file} />
          </li>
        ))}
      </ul>
      {zplFiles.length === 0 ? null : (
        <p>
          Abra o arquivo no programa da sua impressora Zebra, como faz com a etiqueta baixada no
          Mercado Livre.
        </p>
      )}
    </>
  );
}

/** Each order's latest answer: a label made again replaces the refusal of the round before. */
function latestResults(rounds: readonly BatchLabelsReport[]): LabelItemResult[] {
  const latest = new Map<string, LabelItemResult>();
  for (const round of rounds) {
    for (const result of round.results) {
      latest.set(result.shipmentId, result);
    }
  }
  return [...latest.values()];
}

/** "Gerar de novo as 3 que a Shopee não terminou": only those, asking Shopee for new documents. */
function RenewButton({
  supplierId,
  shipmentIds,
  onRenewed,
}: {
  supplierId: string;
  shipmentIds: readonly string[];
  onRenewed: (report: BatchLabelsReport) => void;
}) {
  const labels = useBatchLabels(supplierId);
  if (shipmentIds.length === 0) {
    return null;
  }
  const renew = () =>
    labels.mutate(
      { shipmentIds, format: "pdf", renewDocument: true },
      {
        onSuccess: onRenewed,
        onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
      },
    );
  const count = shipmentIds.length;
  return (
    <Button size="sm" variant="outline" disabled={labels.isPending} onClick={renew}>
      {labels.isPending
        ? "Gerando de novo…"
        : `Gerar de novo ${count === 1 ? "a que" : `as ${count} que`} a Shopee não terminou`}
    </Button>
  );
}

function FailureList({
  failures,
  orderNumbers,
}: {
  failures: readonly Extract<LabelItemResult, { printed: false }>[];
  orderNumbers: ReadonlyMap<string, string>;
}) {
  if (failures.length === 0) {
    return null;
  }
  return (
    <ul className="space-y-1">
      {failures.map((failure) => (
        <li key={failure.shipmentId}>
          <span className="font-medium">
            Pedido {orderNumbers.get(failure.shipmentId) ?? failure.shipmentId}:
          </span>{" "}
          {failure.reason}
        </li>
      ))}
    </ul>
  );
}

/**
 * After a batch print: the PDF, saved on its own, and the ZPLs to save; for each order whose
 * label did not come, the reason; and, when Shopee was still making some, a button that asks for
 * those again. Each round of "make again" adds its own file.
 */
export function BatchLabelsResult({
  supplierId,
  rounds,
  parcels,
  orderNumbers,
  onRenewed,
  onDismiss,
}: {
  supplierId: string;
  rounds: readonly BatchLabelsReport[];
  /** The parcels sent to print, by id: the picking list of each round reads the printed ones. */
  parcels: ReadonlyMap<string, PickingParcel>;
  orderNumbers: ReadonlyMap<string, string>;
  onRenewed: (report: BatchLabelsReport) => void;
  onDismiss: () => void;
}) {
  const results = latestResults(rounds);
  const failures = results.flatMap((result) => (result.printed ? [] : [result]));
  const printedCount = results.length - failures.length;
  const allPrinted = failures.length === 0;
  return (
    <output className="block">
      <Alert variant={allPrinted ? "default" : "destructive"}>
        <Icon icon={allPrinted ? CheckCircleIcon : CloseCircleIcon} aria-hidden="true" />
        <AlertTitle>
          {printedCount} {printedCount === 1 ? "etiqueta pronta" : "etiquetas prontas"}
          {allPrinted
            ? ""
            : `, ${failures.length} não ${failures.length === 1 ? "veio" : "vieram"}`}
        </AlertTitle>
        <AlertDescription className="space-y-3">
          {rounds.map((round, index) => (
            // Rounds only grow at the end, so the position names each one for good.
            <LabelFiles key={index} round={round} parcels={parcels} renewed={index > 0} />
          ))}
          <FailureList failures={failures} orderNumbers={orderNumbers} />
          <div className="flex flex-wrap gap-2">
            <RenewButton
              supplierId={supplierId}
              shipmentIds={stillPreparingShipments(failures)}
              onRenewed={onRenewed}
            />
            <Button size="sm" variant="outline" onClick={onDismiss}>
              Fechar
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </output>
  );
}
