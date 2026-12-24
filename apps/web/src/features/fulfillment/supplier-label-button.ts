import type { LabelFormat } from "@sellbridge/shared/schemas";

/**
 * The supplier's print button: the marketplace's label, or the file the reseller sent on a sale
 * typed by hand, whose ZPL is saved for the Zebra printer's program instead of opening.
 */
export function supplierLabelButton(resellerFormat: LabelFormat | null, printed: boolean): string {
  if (resellerFormat === null) {
    return printed ? "Reimprimir etiqueta do marketplace" : "Imprimir etiqueta do marketplace";
  }
  if (resellerFormat === "zpl") {
    return printed ? "Baixar de novo a etiqueta Zebra" : "Baixar etiqueta Zebra";
  }
  return printed ? "Reimprimir etiqueta de envio" : "Imprimir etiqueta de envio";
}
