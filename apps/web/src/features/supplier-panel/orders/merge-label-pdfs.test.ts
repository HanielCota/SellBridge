import { PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { LabelFile } from "./batch-labels";
import { A4_SHEET } from "./label-sheet";
import { mergeLabelPdfs } from "./merge-label-pdfs";
import type { PickingList } from "./picking-list";
import { PICKING_ROWS_PER_SHEET } from "./picking-list-pdf";

const MERCADO_LIVRE_PAGE: [number, number] = [283, 425];
const A4_PAGE: [number, number] = [A4_SHEET.width, A4_SHEET.height];

async function pdfWithPages(pages: number, size: [number, number]): Promise<LabelFile> {
  const document = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) {
    document.addPage(size).drawRectangle({ width: 50, height: 50 });
  }
  const bytes = await document.save();
  return {
    storeName: "Ana Moda",
    carrier: "Shopee Xpress",
    labelCount: pages,
    format: "pdf",
    contentBase64: Buffer.from(bytes).toString("base64"),
  };
}

function pickingWith(lineCount: number): PickingList {
  return {
    parcelCount: lineCount,
    pieceCount: lineCount,
    lines: Array.from({ length: lineCount }, (_, index) => ({
      sku: `SKU-${index}`,
      title: `Vestido midi ${index} - Preto M ✨`,
      imageUrl: null,
      quantity: 1,
    })),
  };
}

async function merged(files: LabelFile[], picking: PickingList | null) {
  return await PDFDocument.load(await mergeLabelPdfs({ files, picking, photos: new Map() }));
}

describe("mergeLabelPdfs", () => {
  it("puts every label page of every file on an A4 sheet of its own", async () => {
    const files = [
      await pdfWithPages(2, MERCADO_LIVRE_PAGE),
      await pdfWithPages(3, MERCADO_LIVRE_PAGE),
    ];

    const document = await merged(files, null);

    expect(document.getPageCount()).toBe(5);
    for (const page of document.getPages()) {
      expect(page.getSize().width).toBeCloseTo(A4_SHEET.width);
      expect(page.getSize().height).toBeCloseTo(A4_SHEET.height);
    }
  });

  it("keeps a page that already is A4 as it came", async () => {
    const document = await merged([await pdfWithPages(2, A4_PAGE)], null);

    expect(document.getPageCount()).toBe(2);
  });

  it("keeps a blank page instead of failing the whole file", async () => {
    const blank = await PDFDocument.create();
    blank.addPage(MERCADO_LIVRE_PAGE);
    const file: LabelFile = {
      ...(await pdfWithPages(1, MERCADO_LIVRE_PAGE)),
      contentBase64: Buffer.from(await blank.save()).toString("base64"),
    };

    const document = await merged([file], null);

    expect(document.getPageCount()).toBe(1);
  });

  it("opens with the picking list, before the labels", async () => {
    const document = await merged([await pdfWithPages(1, MERCADO_LIVRE_PAGE)], pickingWith(3));

    expect(document.getPageCount()).toBe(2);
  });

  it("gives the picking list one more sheet when its rows do not fit one", async () => {
    const picking = pickingWith(PICKING_ROWS_PER_SHEET + 1);

    const document = await merged([await pdfWithPages(1, MERCADO_LIVRE_PAGE)], picking);

    expect(document.getPageCount()).toBe(3);
  });

  it("refuses an empty batch", async () => {
    await expect(mergeLabelPdfs({ files: [], picking: null, photos: new Map() })).rejects.toThrow(
      /No label PDF/,
    );
  });
});
