import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  MAX_RESELLER_LABEL_BYTES,
  MAX_RESELLER_LABEL_PAGES,
  resellerLabelFormat,
} from "@sellbridge/shared/reseller-label-file";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { formatFileSize } from "@/lib/file-size";
import { isLabelImage, isPlainTextLabel } from "./label-file";
import { imageToCanvas } from "./label-ocr";

/** A label file checked in the browser and ready to send: a PDF, or ZPL for a Zebra printer. */
export interface PickedLabel {
  readonly fileName: string;
  readonly format: LabelFormat;
  readonly file: Blob;
}

/** The longest side of a photo's page: a shipping label is 10 x 15 cm. */
const PHOTO_PAGE_SIDE_IN_POINTS = 425;
const PHOTO_QUALITY = 0.85;

export const PLAIN_TEXT_LABEL =
  "Este arquivo de texto não dá para imprimir como etiqueta. Envie a etiqueta em PDF, foto ou ZPL.";
const LOCKED_PDF = "Este PDF tem senha. Baixe a etiqueta de novo no canal de venda, sem senha.";
const BROKEN_PDF = "Não foi possível abrir este PDF. Baixe a etiqueta de novo e envie.";

/**
 * Checks the file the reseller chose and turns a photo into a PDF, so the supplier prints it like
 * any other label. Null for plain text: it only holds the address.
 *
 * @throws {AppError} VALIDATION with what is wrong and what to send instead.
 */
export async function pickLabel(file: File): Promise<PickedLabel | null> {
  if (await isPlainTextLabel(file)) {
    return null;
  }
  const printable = isLabelImage(file) ? await photoToPdf(file) : file;
  if (printable.size > MAX_RESELLER_LABEL_BYTES) {
    throw validationError(
      `A etiqueta tem ${formatFileSize(printable.size)}; o limite é ${formatFileSize(MAX_RESELLER_LABEL_BYTES)}. Baixe só a desta venda.`,
    );
  }
  const bytes = new Uint8Array(await printable.arrayBuffer());
  const format = resellerLabelFormat(bytes);
  if (format === "pdf") {
    await assertPrintablePdf(bytes);
  }
  const type = format === "pdf" ? "application/pdf" : "text/plain";
  return { fileName: file.name, format, file: new Blob([bytes], { type }) };
}

async function assertPrintablePdf(bytes: Uint8Array): Promise<void> {
  const pages = await pdfPageCount(bytes);
  if (pages > MAX_RESELLER_LABEL_PAGES) {
    throw validationError(
      `Este PDF tem ${pages} páginas, e o limite é ${MAX_RESELLER_LABEL_PAGES}. Baixe só a etiqueta desta venda, para não mandar a de outro comprador.`,
    );
  }
}

/** Opened with the library that later joins the supplier's batch: what fails there fails here. */
async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const { EncryptedPDFError, PDFDocument } = await import("@cantoo/pdf-lib");
  try {
    const document = await PDFDocument.load(bytes);
    return document.getPageCount();
  } catch (error) {
    if (error instanceof EncryptedPDFError) {
      throw validationError(LOCKED_PDF);
    }
    logger.warn("reseller_label.pdf_unreadable", { error });
    throw validationError(BROKEN_PDF);
  }
}

async function photoToPdf(photo: File): Promise<Blob> {
  const [canvas, { PDFDocument }] = await Promise.all([
    imageToCanvas(photo),
    import("@cantoo/pdf-lib"),
  ]);
  const document = await PDFDocument.create();
  const image = await document.embedJpg(await jpegOf(canvas));
  const scale = PHOTO_PAGE_SIDE_IN_POINTS / Math.max(image.width, image.height);
  const size = { width: image.width * scale, height: image.height * scale };
  document.addPage([size.width, size.height]).drawImage(image, size);
  return new Blob([await document.save()], { type: "application/pdf" });
}

async function jpegOf(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const jpeg = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY);
  });
  if (jpeg === null) {
    throw validationError("Não foi possível abrir esta imagem. Envie uma foto em JPG ou PNG.");
  }
  return jpeg.arrayBuffer();
}
