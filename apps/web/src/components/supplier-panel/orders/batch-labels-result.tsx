import { Icon } from "@/components/icons/icon";
import { CheckCircleIcon, CloseCircleIcon } from "@/components/icons/solar";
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
  type LabelLayout,
  type PdfGroup,
  pdfGroups,
  stillPreparingShipments,
} from "@/features/supplier-panel/orders/label-print-files";
import { mergeLabelPdfs } from "@/features/supplier-panel/orders/merge-label-pdfs";
import { useBatchLabels } from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";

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

type PdfLink = { group: PdfGroup; url: string | null };

/** Each group merged into one PDF in the browser, its link freed when the result closes. */
function usePdfLinks(files: readonly LabelFile[], layout: LabelLayout): PdfLink[] {
  const [links, setLinks] = useState<PdfLink[]>(() =>
    pdfGroups(files, layout).map((group) => ({ group, url: null })),
  );
  useEffect(() => {
    const groups = pdfGroups(files, layout);
    const urls: string[] = [];
    let cancelled = false;
    const merge = async () => {
      try {
        for (const group of groups) {
          const bytes = await mergeLabelPdfs(group.files);
          if (cancelled) {
            return;
          }
          urls.push(URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })));
          setLinks(groups.map((each, index) => ({ group: each, url: urls[index] ?? null })));
        }
      } catch {
        // A file the browser cannot read is the one thing that fails here: the supplier is told.
        toast.error("Não foi possível juntar as etiquetas. Imprima de novo.", {
          id: "action-error",
        });
      }
    };
    void merge();
    return () => {
      cancelled = true;
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [files, layout]);
  return links;
}

/** "Abrir as 126 etiquetas", or "Abrir etiquetas · Correios (26)" when each carrier has its own. */
function pdfLinkName(group: PdfGroup, renewed: boolean): string {
  const count = group.labelCount;
  if (group.carrier === null && renewed) {
    return `Abrir as geradas de novo (${count})`;
  }
  if (group.carrier === null) {
    return count === 1 ? "Abrir a etiqueta" : `Abrir as ${count} etiquetas`;
  }
  const what = renewed ? "Abrir as geradas de novo" : "Abrir etiquetas";
  return `${what} · ${group.carrier} (${count})`;
}

function PdfFileLink({ link, renewed }: { link: PdfLink; renewed: boolean }) {
  const name = pdfLinkName(link.group, renewed);
  if (link.url === null) {
    return (
      <Button size="sm" disabled>
        Juntando as etiquetas…
      </Button>
    );
  }
  return (
    <Button asChild size="sm">
      <a href={link.url} target="_blank" rel="noopener noreferrer">
        {name}
      </a>
    </Button>
  );
}

/** One round's files: the PDFs to open, the ZPLs to save, with how to print the ZPL. */
function LabelFiles({
  files,
  layout,
  renewed,
}: {
  files: readonly LabelFile[];
  layout: LabelLayout;
  renewed: boolean;
}) {
  const pdfLinks = usePdfLinks(files, layout);
  const zplFiles = files.filter((file) => file.format === "zpl");
  if (files.length === 0) {
    return null;
  }
  return (
    <>
      <ul className="flex flex-wrap gap-2">
        {pdfLinks.map((link) => (
          <li key={link.group.carrier ?? "all"}>
            <PdfFileLink link={link} renewed={renewed} />
          </li>
        ))}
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
 * After a batch print: the PDFs to open (one, or one per carrier) and the ZPLs to save; for each
 * order whose label did not come, the reason; and, when Shopee was still making some, a button
 * that asks for those again. Each round of "make again" adds its own files.
 */
export function BatchLabelsResult({
  supplierId,
  rounds,
  layout,
  orderNumbers,
  onRenewed,
  onDismiss,
}: {
  supplierId: string;
  rounds: readonly BatchLabelsReport[];
  layout: LabelLayout;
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
            <LabelFiles key={index} files={round.files} layout={layout} renewed={index > 0} />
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
