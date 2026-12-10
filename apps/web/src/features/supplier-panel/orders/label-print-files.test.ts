import { describe, expect, it } from "vitest";
import type { BatchLabelsReport, LabelFile } from "./batch-labels";
import {
  chunked,
  mergedReport,
  pdfGroups,
  printLabelsInChunks,
  stillPreparingShipments,
} from "./label-print-files";

function file(overrides: Partial<LabelFile>): LabelFile {
  return {
    storeName: "Ana Moda",
    carrier: null,
    labelCount: 1,
    format: "pdf",
    contentBase64: "",
    ...overrides,
  };
}

describe("chunked", () => {
  it("splits 126 orders into calls of 10, the last one with what is left", () => {
    const ids = Array.from({ length: 126 }, (_, index) => `s${index}`);

    const chunks = chunked(ids, 10);

    expect(chunks).toHaveLength(13);
    expect(chunks.at(-1)).toHaveLength(6);
    expect(chunks.flat()).toEqual(ids);
  });

  it("gives no call for an empty selection", () => {
    expect(chunked([], 10)).toEqual([]);
  });

  it("refuses a chunk size that is not a positive integer", () => {
    expect(() => chunked(["s1"], 0)).toThrow(/positive integer/);
  });
});

describe("mergedReport", () => {
  it("adds up the files and results of every call", () => {
    const first = file({ carrier: "Correios" });
    const second = file({ carrier: "Shopee Xpress" });

    const report = mergedReport([
      {
        files: [first],
        results: [{ shipmentId: "s1", printed: true }],
        printedCount: 1,
        failedCount: 0,
      },
      {
        files: [second],
        results: [{ shipmentId: "s2", printed: false, reason: "Ainda não saiu." }],
        printedCount: 0,
        failedCount: 1,
      },
    ]);

    expect(report.files).toEqual([first, second]);
    expect(report.printedCount).toBe(1);
    expect(report.failedCount).toBe(1);
  });
});

describe("pdfGroups", () => {
  const xpressA = file({ storeName: "Loja A", carrier: "Shopee Xpress", labelCount: 50 });
  const correios = file({ storeName: "Loja A", carrier: "Correios", labelCount: 26 });
  const xpressB = file({ storeName: "Loja B", carrier: "Shopee Xpress", labelCount: 50 });
  const zpl = file({ format: "zpl" });

  it("puts every label in one PDF, carrier after carrier", () => {
    const groups = pdfGroups([xpressA, correios, xpressB, zpl], "together");

    expect(groups).toEqual([
      { carrier: null, labelCount: 126, files: [correios, xpressA, xpressB] },
    ]);
  });

  it("makes one PDF per carrier, joining the stores that use it", () => {
    const groups = pdfGroups([xpressA, correios, xpressB], "per_carrier");

    expect(groups.map((group) => [group.carrier, group.labelCount])).toEqual([
      ["Correios", 26],
      ["Shopee Xpress", 100],
    ]);
  });

  it("names Mercado Livre files, which have no carrier, after the channel", () => {
    const groups = pdfGroups([file({ labelCount: 3 })], "per_carrier");

    expect(groups.map((group) => group.carrier)).toEqual(["Mercado Livre"]);
  });

  it("gives no PDF when every label came as ZPL", () => {
    expect(pdfGroups([zpl], "together")).toEqual([]);
  });
});

describe("stillPreparingShipments", () => {
  it("lists only the orders Shopee was still preparing", () => {
    const ids = stillPreparingShipments([
      { shipmentId: "s1", printed: true },
      { shipmentId: "s2", printed: false, reason: "Ainda preparando.", stillPreparing: true },
      { shipmentId: "s3", printed: false, reason: "Confirme a coleta.", stillPreparing: false },
      { shipmentId: "s4", printed: false, reason: "Já saiu." },
    ]);

    expect(ids).toEqual(["s2"]);
  });
});

function printedReport(shipmentIds: readonly string[]): BatchLabelsReport {
  return {
    files: [file({ labelCount: shipmentIds.length })],
    results: shipmentIds.map((shipmentId) => ({ shipmentId, printed: true as const })),
    printedCount: shipmentIds.length,
    failedCount: 0,
  };
}

describe("printLabelsInChunks", () => {
  it("keeps the labels of earlier calls when a later call fails", async () => {
    const ids = Array.from({ length: 25 }, (_, index) => `s${index}`);
    let calls = 0;
    const printChunk = async (chunk: string[]) => {
      calls += 1;
      if (calls === 2) {
        throw new Error("A Shopee demorou para responder.");
      }
      return printedReport(chunk);
    };

    const report = await printLabelsInChunks(ids, printChunk, () => undefined);

    expect(calls).toBe(2);
    expect(report.files).toHaveLength(1);
    expect(report.printedCount).toBe(10);
    expect(report.failedCount).toBe(15);
    expect(report.results.map((result) => result.shipmentId)).toEqual(ids);
    expect(report.results.at(-1)).toEqual({
      shipmentId: "s24",
      printed: false,
      reason: "A Shopee demorou para responder.",
    });
  });

  it("fails as a whole when the first call fails, since nothing was printed", async () => {
    const failure = new Error("connection reset");

    const run = printLabelsInChunks(
      ["s1"],
      async () => await Promise.reject(failure),
      () => undefined,
    );

    await expect(run).rejects.toBe(failure);
  });

  it("reports the orders finished after every call", async () => {
    const ids = Array.from({ length: 15 }, (_, index) => `s${index}`);
    const finished: number[] = [];

    await printLabelsInChunks(
      ids,
      async (chunk) => printedReport(chunk),
      (count) => finished.push(count),
    );

    expect(finished).toEqual([10, 15]);
  });
});
