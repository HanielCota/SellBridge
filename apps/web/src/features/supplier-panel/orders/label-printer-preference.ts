import { labelFormatSchema, type LabelFormat } from "@sellbridge/shared/schemas";

const STORAGE_KEY = "sellbridge-label-printer";
const DEFAULT_PRINTER: LabelFormat = "pdf";

/** The printer this browser printed with last; the common printer the first time. */
export function savedLabelPrinter(storage: Pick<Storage, "getItem"> | null): LabelFormat {
  if (storage === null) {
    return DEFAULT_PRINTER;
  }
  try {
    const parsed = labelFormatSchema.safeParse(storage.getItem(STORAGE_KEY));
    return parsed.success ? parsed.data : DEFAULT_PRINTER;
  } catch {
    // Storage may be unavailable (private mode): the common printer is the default.
    return DEFAULT_PRINTER;
  }
}

/** Remembers the printer for the next batch, so a Zebra user never picks it again. */
export function saveLabelPrinter(storage: Pick<Storage, "setItem"> | null, format: LabelFormat) {
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, format);
  } catch {
    // Storage may be unavailable (private mode): the next batch starts from the default.
  }
}

/** The browser's storage, or null on the server and where the browser refuses it. */
export function browserStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    // Some privacy settings throw on the mere access.
    return null;
  }
}
