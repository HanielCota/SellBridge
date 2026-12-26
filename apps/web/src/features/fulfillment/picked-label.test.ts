import { PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { pickLabel } from "./picked-label";

async function pdfFile(pages: number, password?: string): Promise<File> {
  const document = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) {
    document.addPage([283, 425]);
  }
  if (password !== undefined) {
    document.encrypt({ userPassword: password, ownerPassword: password });
  }
  const bytes = await document.save();
  return new File([new Uint8Array(bytes)], "etiqueta.pdf", { type: "application/pdf" });
}

describe("pickLabel", () => {
  it("keeps a PDF as it came", async () => {
    const file = await pdfFile(2);

    const picked = await pickLabel(file);

    expect(picked).toMatchObject({ fileName: "etiqueta.pdf", format: "pdf" });
    expect(await picked?.file.arrayBuffer()).toEqual(await file.arrayBuffer());
  });

  it("refuses a PDF with more than 4 pages, such as a whole day of labels", async () => {
    await expect(pickLabel(await pdfFile(5))).rejects.toThrow(/5 páginas, e o limite é 4/);
  });

  it("refuses a PDF locked with a password, which the supplier could not print", async () => {
    await expect(pickLabel(await pdfFile(1, "segredo"))).rejects.toThrow(/senha/);
  });

  it("refuses a file that only has the name of a PDF", async () => {
    const file = new File(["<html>oi</html>"], "etiqueta.pdf", { type: "application/pdf" });

    await expect(pickLabel(file)).rejects.toThrow(/etiqueta/i);
  });

  it("recognizes a Zebra label", async () => {
    const file = new File(["^XA^FO50,50^FDAna^FS^XZ"], "etiqueta.txt", { type: "text/plain" });

    await expect(pickLabel(file)).resolves.toMatchObject({ format: "zpl" });
  });

  it("has no label in a plain text: it only holds the address", async () => {
    const file = new File(["Destinatário: Ana\nRua A, 10"], "e.txt", { type: "text/plain" });

    await expect(pickLabel(file)).resolves.toBeNull();
  });
});
