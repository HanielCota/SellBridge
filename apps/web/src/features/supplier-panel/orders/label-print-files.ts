import { errorMessage } from "@/lib/errors";
import type { BatchLabelsReport, LabelFile, LabelItemResult } from "./batch-labels";

/**
 * Orders sent to the server per call. The supplier selects any number; each call stays short
 * (a Shopee label is several marketplace calls), and the progress moves between calls.
 */
export const LABEL_CHUNK_SIZE = 10;

/** How the PDFs come out: everything in one file, grouped by carrier, or one file per carrier. */
export type LabelLayout = "together" | "per_carrier";

/** Mercado Livre's file names no carrier: its labels group under the channel's name. */
const MERCADO_LIVRE_GROUP = "Mercado Livre";

/** One PDF to open: the files merged into it, in carrier order. `carrier` is null for all of them. */
export interface PdfGroup {
  carrier: string | null;
  labelCount: number;
  files: readonly LabelFile[];
}

export function chunked<Item>(items: readonly Item[], size: number): Item[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`Chunk size must be a positive integer, got ${size}`);
  }
  const chunks: Item[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/** The answers of every server call as one report, as if the batch had gone in one call. */
export function mergedReport(reports: readonly BatchLabelsReport[]): BatchLabelsReport {
  const files: LabelFile[] = [];
  const results: LabelItemResult[] = [];
  for (const report of reports) {
    files.push(...report.files);
    results.push(...report.results);
  }
  const printedCount = results.filter((result) => result.printed).length;
  return { files, results, printedCount, failedCount: results.length - printedCount };
}

function unansweredReport(shipmentIds: readonly string[], reason: string): BatchLabelsReport {
  return {
    files: [],
    results: shipmentIds.map((shipmentId) => ({ shipmentId, printed: false, reason })),
    printedCount: 0,
    failedCount: shipmentIds.length,
  };
}

/**
 * Sends the orders `LABEL_CHUNK_SIZE` at a time and merges the answers. A failed call stops the
 * run: its orders and the ones not sent yet come back refused with the reason, so the labels
 * the earlier calls already emitted (and recorded as printed) still reach the supplier. When
 * the first call fails nothing was printed, and the error goes up as it is.
 */
export async function printLabelsInChunks(
  shipmentIds: readonly string[],
  printChunk: (chunk: string[]) => Promise<BatchLabelsReport>,
  onProgress: (finished: number) => void,
): Promise<BatchLabelsReport> {
  const chunks = chunked(shipmentIds, LABEL_CHUNK_SIZE);
  const reports: BatchLabelsReport[] = [];
  let finished = 0;
  for (const [index, chunk] of chunks.entries()) {
    try {
      reports.push(await printChunk(chunk));
    } catch (error) {
      if (reports.length === 0) {
        throw error;
      }
      reports.push(unansweredReport(chunks.slice(index).flat(), errorMessage(error)));
      onProgress(shipmentIds.length);
      break;
    }
    finished += chunk.length;
    onProgress(finished);
  }
  return mergedReport(reports);
}

function carrierOf(file: LabelFile): string {
  return file.carrier ?? MERCADO_LIVRE_GROUP;
}

function labelTotal(files: readonly LabelFile[]): number {
  return files.reduce((total, file) => total + file.labelCount, 0);
}

/**
 * The PDFs to open, as the supplier chose: one with every label, carrier after carrier, or one
 * per carrier, joining the stores that use it. Carriers come in alphabetical order.
 */
export function pdfGroups(files: readonly LabelFile[], layout: LabelLayout): PdfGroup[] {
  const pdfs = files.filter((file) => file.format === "pdf");
  const byCarrier = new Map<string, LabelFile[]>();
  for (const file of pdfs) {
    const carrier = carrierOf(file);
    const group = byCarrier.get(carrier);
    if (group === undefined) {
      byCarrier.set(carrier, [file]);
      continue;
    }
    group.push(file);
  }
  const carriers = [...byCarrier.entries()].toSorted(([first], [second]) =>
    first.localeCompare(second, "pt-BR"),
  );
  if (layout === "per_carrier") {
    return carriers.map(([carrier, group]) => ({
      carrier,
      labelCount: labelTotal(group),
      files: group,
    }));
  }
  const ordered = carriers.flatMap(([, group]) => group);
  if (ordered.length === 0) {
    return [];
  }
  return [{ carrier: null, labelCount: labelTotal(ordered), files: ordered }];
}

/** The orders whose label Shopee was still making: asking again may bring them. */
export function stillPreparingShipments(results: readonly LabelItemResult[]): string[] {
  return results.flatMap((result) =>
    !result.printed && result.stillPreparing === true ? [result.shipmentId] : [],
  );
}
