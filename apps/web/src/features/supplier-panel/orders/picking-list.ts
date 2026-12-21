/** What the picking list reads of a printed parcel. */
export interface PickingParcel {
  id: string;
  externalOrderId: string;
  items: readonly { title: string; sku: string; quantity: number; imageUrl: string | null }[];
}

/** One product to take from the shelf: every unit of it across the printed parcels. */
export interface PickingLine {
  sku: string;
  title: string;
  imageUrl: string | null;
  quantity: number;
}

export interface PickingList {
  parcelCount: number;
  pieceCount: number;
  lines: PickingLine[];
}

/** Sizes as a shelf runs, smallest first; any other size comes after them, by name. */
const SIZE_RANK: ReadonlyMap<string, number> = new Map(
  ["PP", "P", "M", "G", "GG", "XG", "XGG", "EG", "EGG"].map((size, rank) => [size, rank]),
);
const UNKNOWN_SIZE_RANK = SIZE_RANK.size;
/** Grid products are titled "Model - Colour Size" (`combinationTitle`). */
const VARIANT_SEPARATOR = " - ";

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function sizeRank(title: string): number {
  const separator = title.lastIndexOf(VARIANT_SEPARATOR);
  if (separator === -1) {
    return UNKNOWN_SIZE_RANK;
  }
  const size = title
    .slice(separator + VARIANT_SEPARATOR.length)
    .split(" ")
    .at(-1);
  return SIZE_RANK.get(size?.toUpperCase() ?? "") ?? UNKNOWN_SIZE_RANK;
}

function modelOf(title: string): string {
  const separator = title.lastIndexOf(VARIANT_SEPARATOR);
  return separator === -1 ? title : title.slice(0, separator);
}

/** Model by name, then sizes in shelf order (P before M before G), then the full title and code. */
export function comparePickingLines(first: PickingLine, second: PickingLine): number {
  const byModel = collator.compare(modelOf(first.title), modelOf(second.title));
  if (byModel !== 0) {
    return byModel;
  }
  const bySize = sizeRank(first.title) - sizeRank(second.title);
  if (bySize !== 0) {
    return bySize;
  }
  const byTitle = collator.compare(first.title, second.title);
  if (byTitle !== 0) {
    return byTitle;
  }
  return collator.compare(first.sku, second.sku);
}

/** Same code is the same product; a product without a code is told apart by its title. */
function lineKey(item: { title: string; sku: string }): string {
  const sku = item.sku.trim();
  return sku === "" ? `title:${item.title.trim()}` : `sku:${sku}`;
}

/** The products of the parcels, each once with its total, in the order the shelf is walked. */
export function pickingList(parcels: readonly PickingParcel[]): PickingList {
  const lines = new Map<string, PickingLine>();
  let pieceCount = 0;
  for (const parcel of parcels) {
    for (const item of parcel.items) {
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        throw new Error(`Parcel ${parcel.id} has an item with quantity ${item.quantity}`);
      }
      pieceCount += item.quantity;
      const key = lineKey(item);
      const line = lines.get(key);
      if (line === undefined) {
        lines.set(key, { ...item, sku: item.sku.trim(), title: item.title.trim() });
        continue;
      }
      lines.set(key, {
        ...line,
        quantity: line.quantity + item.quantity,
        imageUrl: line.imageUrl ?? item.imageUrl,
      });
    }
  }
  return {
    parcelCount: parcels.length,
    pieceCount,
    lines: [...lines.values()].toSorted(comparePickingLines),
  };
}

/**
 * The parcel ids in the picking list's order: each parcel where its first product sits on the
 * list, so the labels come out in the order the products leave the shelf. Ties keep the order
 * number, so the same batch always prints the same way.
 */
export function pickingOrder(parcels: readonly PickingParcel[]): string[] {
  const { lines } = pickingList(parcels);
  const position = new Map(lines.map((line, index) => [lineKey(line), index]));
  const firstLine = (parcel: PickingParcel) => {
    const positions = parcel.items.map((item) => position.get(lineKey(item)) ?? lines.length);
    return positions.length === 0 ? lines.length : Math.min(...positions);
  };
  return parcels
    .map((parcel) => ({ parcel, line: firstLine(parcel) }))
    .toSorted(
      (first, second) =>
        first.line - second.line ||
        collator.compare(first.parcel.externalOrderId, second.parcel.externalOrderId),
    )
    .map(({ parcel }) => parcel.id);
}
