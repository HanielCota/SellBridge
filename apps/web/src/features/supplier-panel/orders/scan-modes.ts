import type { SupplierScanMode } from "@sellbridge/shared/supplier-panel-orders-schema";

/**
 * The reader opens on sending: a read is meant to mark the parcel as shipped without doing it
 * by hand (client meeting, 14/12). Getting a parcel ready stays a choice, second.
 */
export const DEFAULT_SCAN_MODE: SupplierScanMode = "dispatch";

/** The reader's modes, in the order the page shows them. */
export const SCAN_MODE_ORDER: readonly SupplierScanMode[] = ["dispatch", "picking"];

export const SCAN_MODE_LABELS: Record<SupplierScanMode, string> = {
  dispatch: "Marcar como enviado",
  picking: "Marcar como pronto para envio",
};

export const SCAN_MODE_HINTS: Record<SupplierScanMode, string> = {
  dispatch: 'Cada pacote lido fica "Enviado", com o rastreio que já tem.',
  picking: 'Cada pacote lido fica "Pronto para envio", sem ser enviado ainda.',
};
