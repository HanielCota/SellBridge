import { PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { LabelFile } from "./batch-labels";
import { mergeLabelPdfs } from "./merge-label-pdfs";

async function pdfWithPages(pages: number): Promise<LabelFile> {
  const document = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) {
    document.addPage([283, 425]);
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

describe("mergeLabelPdfs", () => {
  it("joins the pages of every file in one PDF", async () => {
    const files = [await pdfWithPages(2), await pdfWithPages(3)];

    const merged = await PDFDocument.load(await mergeLabelPdfs(files));

    expect(merged.getPageCount()).toBe(5);
  });

  it("hands back a single file as it came", async () => {
    const file = await pdfWithPages(1);

    const bytes = await mergeLabelPdfs([file]);

    expect(Buffer.from(bytes).toString("base64")).toBe(file.contentBase64);
  });

  it("refuses an empty group", async () => {
    await expect(mergeLabelPdfs([])).rejects.toThrow(/No label PDF/);
  });
});
