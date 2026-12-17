/** Order numbers and tracking codes are longer than this: anything shorter is a misread. */
export const MIN_SCAN_CODE_LENGTH = 4;

/** Reads kept on screen: a busy afternoon of packing, without the page growing forever. */
export const MAX_LOG_ENTRIES = 50;

/** What the packer checks a read parcel against: who sold it, who bought it and what is in it. */
export interface ScannedParcel {
  marketplace: string;
  shopName: string;
  resellerName: string;
  buyerName: string | null;
  items: { title: string; sku: string; quantity: number; imageUrl: string | null }[];
}

export type ScanLogEntry =
  | { id: string; code: string; reads: number; state: "pending" }
  | {
      id: string;
      code: string;
      reads: number;
      state: "done" | "failed";
      message: string;
      /** Only a read the server found a parcel for. */
      parcel?: ScannedParcel;
    };

/** What is wrong with a typed code before it is sent, or null when it can be looked up. */
export function scanCodeProblem(code: string): string | null {
  if (code.length < MIN_SCAN_CODE_LENGTH) {
    return "Esse código é curto demais. Leia a etiqueta do pacote ou digite o número do pedido.";
  }
  return null;
}

function sameCode(first: string, second: string): boolean {
  return first.toUpperCase() === second.toUpperCase();
}

/**
 * The log with a new read on top: a code read again replaces its earlier line and counts the
 * reads, so one parcel never fills the list with copies.
 */
export function withRead(
  entries: readonly ScanLogEntry[],
  read: { id: string; code: string },
): ScanLogEntry[] {
  const earlier = entries.find((entry) => sameCode(entry.code, read.code));
  const others = entries.filter((entry) => !sameCode(entry.code, read.code));
  const reads = (earlier?.reads ?? 0) + 1;
  return [{ id: read.id, code: read.code, reads, state: "pending" as const }, ...others].slice(
    0,
    MAX_LOG_ENTRIES,
  );
}

/** How many parcels went through and how many need a look, for the line above the list. */
export function scanSummary(entries: readonly ScanLogEntry[]): { done: number; failed: number } {
  return {
    done: entries.filter((entry) => entry.state === "done").length,
    failed: entries.filter((entry) => entry.state === "failed").length,
  };
}
