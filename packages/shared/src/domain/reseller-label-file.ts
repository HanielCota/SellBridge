import { z } from "zod";
import { validationError } from "../runtime/errors.ts";
import { detectAttachmentType } from "../runtime/file-signature.ts";
import type { LabelFormat } from "../schemas/fulfillment.ts";
import { isLabelMarketplace } from "./supplier-order-labels.ts";

/** A label PDF has some hundred KB; a scan of one stays under this. */
export const MAX_RESELLER_LABEL_BYTES = 5 * 1024 * 1024;
/** The label, its declaration and little else: a longer file is likely several sales' labels. */
export const MAX_RESELLER_LABEL_PAGES = 4;

export const RESELLER_LABEL_REQUIRED =
  "Envie a etiqueta desta venda antes de mandar o pedido. Sem ela, o fornecedor não consegue postar.";

const UNPRINTABLE_LABEL =
  "Este arquivo não dá para imprimir como etiqueta. Baixe a etiqueta em PDF no canal de venda e envie de novo.";
const UNSAFE_ZPL =
  "Esta etiqueta de impressora térmica tem comandos que não aceitamos. Baixe a etiqueta em PDF no canal de venda e envie de novo.";

const ZPL_START = "^XA";
const ZPL_END = "^XZ";
/** How many copies one file may ask the printer for (`^PQ`). */
const MAX_ZPL_COPIES = 2;
/** What follows each command mark; a mark followed by anything else is not a known command. */
const ZPL_COMMAND = /[\^~]([\s\S]{0,2})/g;
const ZPL_COPIES = /\^PQ\s*(\d+)/gi;
const ZPL_LABEL = /\^XA[\s\S]*?\^XZ/gi;
/** Outside the labels a printer also obeys plain-text settings: only stored images may be there. */
const ONLY_STORED_IMAGES = /^\s*(?:~DG[\w:.,+/=\s]*)*$/i;

/**
 * The ZPL commands that only draw a label. The file goes straight to the supplier's printer, so
 * the ones that change its settings, network, password or stored files are refused, and so is any
 * command not listed. `^A` takes the font as its second character, hence the prefix check.
 */
const DRAWING_COMMANDS: ReadonlySet<string> = new Set(
  "XA XZ FO FT FD FV FS FB FH FR FW FX FN FP TB BY BC BQ BX B7 B3 BE B2 B0 BO CF CI CW GB GC GD GE GF GS DG XG IM ID LH LL LS LT LR PW PO PM PQ PR PF MM MN MT MD SD MC SN SF".split(
    " ",
  ),
);

function isDrawingCommand(command: string): boolean {
  const name = command.toUpperCase();
  return /^A[A-Z0-9@]/.test(name) || DRAWING_COMMANDS.has(name);
}

/** Read one by one, never as a list: a hostile 5 MB file holds over a million of them. */
function hasOnlyDrawingCommands(zpl: string): boolean {
  for (const [, command = ""] of zpl.matchAll(ZPL_COMMAND)) {
    if (!isDrawingCommand(command)) {
      return false;
    }
  }
  return true;
}

function asksForManyCopies(zpl: string): boolean {
  for (const [, copies] of zpl.matchAll(ZPL_COPIES)) {
    if (Number(copies) > MAX_ZPL_COPIES) {
      return true;
    }
  }
  return false;
}

function assertPrintableZpl(zpl: string): void {
  // The file ends with `^XZ`, so every label opened is closed and this never rescans it.
  const outsideLabels = zpl.replace(ZPL_LABEL, "");
  const drawsOnly = hasOnlyDrawingCommands(zpl) && ONLY_STORED_IMAGES.test(outsideLabels);
  if (!drawsOnly || asksForManyCopies(zpl)) {
    throw validationError(UNSAFE_ZPL);
  }
}

function zplOf(bytes: Uint8Array): string | null {
  const text = new TextDecoder().decode(bytes).trim();
  const label = text.toUpperCase();
  return label.includes(ZPL_START) && label.endsWith(ZPL_END) ? text : null;
}

/** A label file on its way to the server; the content is checked there, once decoded. */
export const labelBase64Schema = z
  .base64("Não foi possível ler o arquivo da etiqueta.")
  .max(
    Math.ceil(MAX_RESELLER_LABEL_BYTES / 3) * 4,
    "A etiqueta passa do limite de 5 MB. Baixe de novo só a desta venda.",
  );

/**
 * The format of a label file, read from its content and never from its name. Photos are not here:
 * the browser turns them into a PDF before sending.
 *
 * @throws {AppError} VALIDATION when the file is empty, over the limit or not a printable label.
 */
export function resellerLabelFormat(bytes: Uint8Array): LabelFormat {
  if (bytes.length > MAX_RESELLER_LABEL_BYTES) {
    throw validationError("A etiqueta passa do limite de 5 MB. Baixe de novo só a desta venda.");
  }
  if (detectAttachmentType(bytes) === "application/pdf") {
    return "pdf";
  }
  const zpl = zplOf(bytes);
  if (zpl === null) {
    throw validationError(UNPRINTABLE_LABEL);
  }
  assertPrintableZpl(zpl);
  return "zpl";
}

/**
 * Whether the forward waits for the label: a sale typed by hand has no store to take it from. With
 * two parcels each one has its own label, added on the order page; an own parcel needs none here.
 */
export function forwardNeedsResellerLabel(sale: {
  readonly manualSale: boolean;
  readonly marketplace: string;
  readonly catalogKinds: readonly ("seller" | "supplier")[];
}): boolean {
  return (
    sale.manualSale &&
    isLabelMarketplace(sale.marketplace) &&
    sale.catalogKinds.length === 1 &&
    sale.catalogKinds[0] === "supplier"
  );
}
