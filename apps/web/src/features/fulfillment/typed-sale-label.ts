import { forwardNeedsResellerLabel } from "@sellbridge/shared/reseller-label-file";

/**
 * Where the label of an order being forwarded comes from:
 * - `store`: the connected store has it;
 * - `required`: a sale typed by hand, whose file goes along to its one supplier;
 * - `per_parcel`: a typed sale of several parcels, each with its own file, added after forwarding;
 * - `own_shipping`: a typed sale the reseller ships, with the label already in hand.
 */
export type ForwardLabelSource = "store" | "required" | "per_parcel" | "own_shipping";

interface LabelSale {
  readonly order: { readonly manualSale: boolean; readonly marketplace: string };
  readonly items: readonly {
    readonly supplierId: string | null;
    readonly catalogKind: "seller" | "supplier" | null;
  }[];
}

export function forwardLabelSource({ order, items }: LabelSale): ForwardLabelSource {
  if (!order.manualSale) {
    return "store";
  }
  const kindBySupplier = new Map(
    items.flatMap((item) =>
      item.supplierId === null || item.catalogKind === null
        ? []
        : [[item.supplierId, item.catalogKind] as const],
    ),
  );
  const catalogKinds = [...kindBySupplier.values()];
  if (forwardNeedsResellerLabel({ ...order, catalogKinds })) {
    return "required";
  }
  return catalogKinds.includes("supplier") ? "per_parcel" : "own_shipping";
}
