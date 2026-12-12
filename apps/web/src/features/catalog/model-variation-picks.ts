import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { type GroupDraft, inGridOrder } from "./bulk-group-drafts";

export interface VariationOption {
  readonly productId: string;
  readonly size: string | null;
  readonly soldOut: boolean;
}

/** One colour of a model card and its sizes; null colour or size when the grid has none. */
export interface VariationRow {
  readonly color: string | null;
  readonly options: readonly VariationOption[];
}

/** The model's combinations as the picker shows them: a row per colour, sizes in order. */
export function variationRows(members: readonly SellableCatalogProduct[]): VariationRow[] {
  const rows = new Map<string | null, VariationOption[]>();
  for (const member of inGridOrder(members)) {
    const options = rows.get(member.color) ?? [];
    options.push({ productId: member.id, size: member.size, soldOut: member.stock <= 0 });
    rows.set(member.color, options);
  }
  return [...rows].map(([color, options]) => ({ color, options }));
}

export interface ToggleResult {
  readonly deselected: ReadonlySet<string>;
  /** True when the click would leave the model with nothing to publish: nothing changed. */
  readonly refused: boolean;
}

/**
 * Marks or unmarks one combination of a model. The last one kept stays kept: a listing needs at
 * least one colour or size.
 */
export function toggleVariation(
  deselected: ReadonlySet<string>,
  productId: string,
  memberIds: readonly string[],
): ToggleResult {
  if (deselected.has(productId)) {
    return {
      deselected: new Set([...deselected].filter((id) => id !== productId)),
      refused: false,
    };
  }
  const keptAfter = memberIds.filter((id) => id !== productId && !deselected.has(id));
  if (keptAfter.length === 0) {
    return { deselected, refused: true };
  }
  return { deselected: new Set([...deselected, productId]), refused: false };
}

/** The products the batch publishes: every one she did not unmark. */
export function keptProducts<Product extends { id: string }>(
  products: readonly Product[],
  deselected: ReadonlySet<string>,
): Product[] {
  return products.filter((product) => !deselected.has(product.id));
}

/** The model listings with the unmarked combinations left out of what is sent. */
export function draftsWithPicks(
  drafts: readonly GroupDraft[],
  deselected: ReadonlySet<string>,
): GroupDraft[] {
  return drafts.map((draft) =>
    draft.fromModel
      ? {
          ...draft,
          products: draft.products.map((entry) => ({
            ...entry,
            checked: !deselected.has(entry.productId),
          })),
        }
      : draft,
  );
}
