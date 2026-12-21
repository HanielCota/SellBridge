import type { CatalogSaveDraftInput } from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { parseDraft, type PanelFormValues } from "./draft-form";

export const AUTOSAVE_DELAY_MILLISECONDS = 800;

export type AutosaveState =
  | { kind: "idle" }
  | { kind: "needs-sku" }
  /** The grid form waits for the product's name before its first save. */
  | { kind: "needs-title" }
  | { kind: "invalid"; errors: Record<string, string> }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "conflict"; message: string }
  /** A raised cost waits: the supplier reads how many listings it puts at a loss and decides. */
  | { kind: "confirm-cost"; costRise: CostRiseNotice }
  | { kind: "error"; message: string };

export interface StoredVersion {
  updatedAt: Date;
  stock: number;
}

/** A cost raise the server held back, with the resellers' live listings it puts at a loss. */
export interface CostRiseNotice {
  costCents: number;
  previousCostCents: number;
  listings: number;
  resellers: number;
}

export type SaveDraftResult<TProduct extends StoredVersion> =
  | { saved: true; product: TProduct }
  | { saved: false; conflict: string }
  | { saved: false; costRise: CostRiseNotice };

interface AutosaverOptions<TProduct extends StoredVersion> {
  base: Pick<CatalogSaveDraftInput, "supplierId" | "productId">;
  initialValues: PanelFormValues;
  initial: StoredVersion | null;
  saveDraft: (input: CatalogSaveDraftInput) => Promise<SaveDraftResult<TProduct>>;
  onState: (state: AutosaveState) => void;
  describeError: (error: unknown) => string;
  now?: () => Date;
}

/**
 * Saves the form shortly after each change, one request at a time. Every save carries the
 * version and shelf count it was made over, so another tab's edit or a sale stops the autosave
 * with a message instead of being overwritten. Edits typed during a request follow it.
 */
export class DraftAutosaver<TProduct extends StoredVersion> {
  readonly #options: AutosaverOptions<TProduct>;
  #onSaved: (product: TProduct, sentStock: number) => void = () => {};
  #latest: PanelFormValues;
  #lastSent: string;
  #version: string | undefined;
  #expectedStock: number | undefined;
  #inFlight = false;
  #stopped = false;
  #awaitingCostAnswer = false;
  #confirmedCostCents: number | undefined;

  constructor(options: AutosaverOptions<TProduct>) {
    this.#options = options;
    this.#latest = options.initialValues;
    this.#lastSent = JSON.stringify(options.initialValues);
    this.#version = options.initial?.updatedAt.toISOString();
    this.#expectedStock = options.initial?.stock;
  }

  /** Records the newest values; the caller decides when to `flush` (after the debounce). */
  update(values: PanelFormValues): void {
    this.#latest = values;
  }

  /** Who hears about a stored save; replaced as the form re-renders. */
  setOnSaved(listener: (product: TProduct, sentStock: number) => void): void {
    this.#onSaved = listener;
  }

  setSaveDraft(saveDraft: AutosaverOptions<TProduct>["saveDraft"]): void {
    this.#options.saveDraft = saveDraft;
  }

  /** The supplier confirmed the raised cost: it is saved with whatever else changed. */
  async confirmCost(costCents: number): Promise<void> {
    this.#confirmedCostCents = costCents;
    this.#awaitingCostAnswer = false;
    await this.flush();
  }

  /** The supplier kept the old cost; the form puts it back and the next change saves as usual. */
  keepCost(): void {
    this.#awaitingCostAnswer = false;
    this.#options.onState({ kind: "idle" });
  }

  /** Compare exact typed values, rather than reformatted money or server-side stock counts. */
  hasUnsavedChanges(values: PanelFormValues = this.#latest): boolean {
    return this.#inFlight || JSON.stringify(values) !== this.#lastSent;
  }

  async flush(): Promise<void> {
    const values = this.#latest;
    const serialized = JSON.stringify(values);
    if (
      this.#inFlight ||
      this.#stopped ||
      this.#awaitingCostAnswer ||
      serialized === this.#lastSent
    ) {
      return;
    }
    if (values.sku.trim() === "") {
      this.#options.onState({ kind: "needs-sku" });
      return;
    }
    try {
      await this.#send(values, serialized);
    } catch (error) {
      this.#options.onState({ kind: "error", message: this.#options.describeError(error) });
    }
    // Edits typed while the request was out are saved right after it.
    if (JSON.stringify(this.#latest) !== serialized) {
      await this.flush();
    }
  }

  async #send(values: PanelFormValues, serialized: string): Promise<void> {
    const options = this.#options;
    const parsed = parseDraft(values, this.#expectedStock);
    if (!parsed.ok) {
      options.onState({ kind: "invalid", errors: parsed.errors });
      return;
    }
    let result: SaveDraftResult<TProduct>;
    this.#inFlight = true;
    try {
      options.onState({ kind: "saving" });
      result = await options.saveDraft({
        ...options.base,
        values: parsed.values,
        expectedUpdatedAt: this.#version,
        expectedStock: this.#expectedStock,
        ...(this.#confirmedCostCents === undefined
          ? {}
          : { confirmedCostCents: this.#confirmedCostCents }),
      });
    } finally {
      this.#inFlight = false;
    }
    if (!result.saved && "costRise" in result) {
      this.#awaitingCostAnswer = true;
      options.onState({ kind: "confirm-cost", costRise: result.costRise });
      return;
    }
    if (!result.saved) {
      this.#stopped = true;
      options.onState({ kind: "conflict", message: result.conflict });
      return;
    }
    this.#lastSent = serialized;
    this.#version = result.product.updatedAt.toISOString();
    this.#expectedStock = result.product.stock;
    options.onState({ kind: "saved", at: (options.now ?? (() => new Date()))() });
    this.#onSaved(result.product, parsed.values.stock);
  }
}
