import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFStream,
} from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { LabelFile } from "./batch-labels";
import { A4_SHEET } from "./label-sheet";
import { mergeLabelPdfs } from "./merge-label-pdfs";
import type { PickingList } from "./picking-list";
import { pageInkOf } from "./page-ink.fixtures";
import { PICKING_ROWS_PER_SHEET } from "./picking-list-pdf";
import { type PageText, type PageTextItem, shopeeSheets } from "./shopee-label-layout";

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
    sentForOrder: null,
  };
}

function labelText(bottom: number, daceNumber: string): PageTextItem[] {
  return [
    { text: "DESTINATÁRIO", left: 30, bottom, width: 60, height: 9 },
    { text: `N.º ${daceNumber}`, left: 60, bottom: bottom - 300, width: 80, height: 9 },
  ];
}

function declarationText(daceNumber: string): PageText {
  return {
    width: A4_SHEET.width,
    height: A4_SHEET.height,
    items: [{ text: `N.º ${daceNumber}`, left: 40, bottom: 700, width: 80, height: 9 }],
  };
}

/** The same file with every page shown turned by `angle` degrees (its /Rotate). */
async function turned(file: LabelFile, angle: number): Promise<LabelFile> {
  const document = await PDFDocument.load(Buffer.from(file.contentBase64, "base64"));
  for (const page of document.getPages()) {
    page.setRotation(degrees(angle));
  }
  return { ...file, contentBase64: Buffer.from(await document.save()).toString("base64") };
}

/** Shopee's file as its text reads: a sheet with two labels, then each one's declaration. */
async function twoLabelsAndDeclarations(): Promise<PageText[]> {
  const items = [...labelText(810, "9047501"), ...labelText(400, "9047502")];
  return [
    {
      width: A4_SHEET.width,
      height: A4_SHEET.height,
      items,
      ink: pageInkOf(A4_SHEET.height, items),
    },
    declarationText("9047501"),
    declarationText("9047502"),
  ];
}

/** The box of the page drawn on the first sheet of the file, in the source page's own space. */
function drawnBox(document: PDFDocument): number[] {
  const [page] = document.getPages();
  const xObjects = page?.node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
  const [first] = xObjects?.values() ?? [];
  const form = first === undefined ? undefined : document.context.lookup(first, PDFStream);
  const box = form?.dict.lookup(PDFName.of("BBox"), PDFArray);
  return (box?.asArray() ?? []).map((entry) =>
    entry instanceof PDFNumber ? entry.asNumber() : NaN,
  );
}

async function noText(): Promise<PageText[]> {
  return [];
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

  it("keeps a turned label page as it came, so it never prints sideways", async () => {
    const file = await turned(await pdfWithPages(1, MERCADO_LIVRE_PAGE), 90);

    const [page] = (await merged([file], null)).getPages();

    expect(page?.getRotation().angle).toBe(90);
    expect(page?.getSize().width).toBeCloseTo(MERCADO_LIVRE_PAGE[0]);
  });

  it("prints a turned Shopee file as it came instead of cutting it", async () => {
    const shopee = await turned(await pdfWithPages(3, A4_PAGE), 180);

    const bytes = await mergeLabelPdfs({
      files: [shopee],
      picking: null,
      photos: new Map(),
      readPageText: twoLabelsAndDeclarations,
    });

    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  });

  it("cuts Shopee's sheet into one label per sheet, each followed by its declaration", async () => {
    const shopee = await pdfWithPages(3, A4_PAGE);

    const bytes = await mergeLabelPdfs({
      files: [shopee],
      picking: null,
      photos: new Map(),
      readPageText: twoLabelsAndDeclarations,
    });

    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(4);
  });

  it("cuts the label where it sits when the page does not start at the origin", async () => {
    const source = await PDFDocument.create();
    for (let index = 0; index < 3; index += 1) {
      const page = source.addPage(A4_PAGE);
      page.setMediaBox(20, 100, A4_SHEET.width, A4_SHEET.height);
      page.moveTo(20, 100);
      page.drawRectangle({ width: 50, height: 50 });
    }
    const shopee: LabelFile = {
      storeName: "Ana Moda",
      carrier: "Shopee Xpress",
      labelCount: 2,
      format: "pdf",
      contentBase64: Buffer.from(await source.save()).toString("base64"),
      sentForOrder: null,
    };
    const [firstLabel] = shopeeSheets(await twoLabelsAndDeclarations()) ?? [];
    if (firstLabel?.kind !== "label") {
      throw new Error("The layout found no label to cut");
    }

    const bytes = await mergeLabelPdfs({
      files: [shopee],
      picking: null,
      photos: new Map(),
      readPageText: twoLabelsAndDeclarations,
    });

    const { box } = firstLabel;
    expect(drawnBox(await PDFDocument.load(bytes))).toEqual([
      box.left + 20,
      box.bottom + 100,
      box.right + 20,
      box.top + 100,
    ]);
  });

  it("prints Shopee's sheets as they came when their layout is not recognised", async () => {
    const shopee = await pdfWithPages(2, A4_PAGE);

    const bytes = await mergeLabelPdfs({
      files: [shopee],
      picking: null,
      photos: new Map(),
      readPageText: noText,
    });

    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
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

  it("prints a file the reseller sent with the others, each page on its own sheet", async () => {
    const sent = { ...(await pdfWithPages(2, MERCADO_LIVRE_PAGE)), sentForOrder: "2412ABC" };
    const shopee = await pdfWithPages(1, A4_PAGE);

    const printed = await mergeLabelPdfs({
      files: [sent, shopee],
      picking: null,
      photos: new Map(),
    });

    expect((await PDFDocument.load(printed)).getPageCount()).toBe(3);
  });

  it("keeps the other labels when a file the reseller sent does not open", async () => {
    const broken = {
      ...(await pdfWithPages(1, A4_PAGE)),
      contentBase64: Buffer.from("%PDF-1.7 broken").toString("base64"),
      sentForOrder: "2412ABC📦",
    };
    const shopee = await pdfWithPages(1, A4_PAGE);

    const printed = await mergeLabelPdfs({
      files: [broken, shopee],
      picking: null,
      photos: new Map(),
    });

    // The sheet that says which order's label did not open, then the good label.
    expect((await PDFDocument.load(printed)).getPageCount()).toBe(2);
  });
});
