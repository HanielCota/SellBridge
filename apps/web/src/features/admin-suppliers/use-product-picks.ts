import { useMemo, useState } from "react";
import {
  refusedWithTitles,
  togglePage,
  togglePick,
  type BatchResult,
  type PickedProduct,
  type ProductPicks,
} from "./product-selection";

/**
 * The team's picks on a supplier's product list, kept across pages, and what the last bulk
 * action left as it was. After an action only the refused products stay picked, so the team can
 * fix them and try again.
 */
export function useProductPicks() {
  const [picks, setPicks] = useState<ProductPicks>(() => new Map());
  const [refused, setRefused] = useState<{ title: string; reason: string }[]>([]);
  const context = useMemo(
    () => ({
      picks,
      onToggle: (product: PickedProduct) => setPicks((current) => togglePick(current, product)),
      onTogglePage: (page: readonly PickedProduct[], checked: boolean) =>
        setPicks((current) => togglePage(current, page, checked)),
    }),
    [picks],
  );
  function afterBatch(result: BatchResult) {
    setRefused(refusedWithTitles(picks, result.refused));
    const stayed = new Set(result.refused.map((item) => item.productId));
    setPicks(new Map([...picks].filter(([id]) => stayed.has(id))));
  }
  return {
    context,
    refused,
    afterBatch,
    clearPicks: () => setPicks(new Map()),
    dismissRefused: () => setRefused([]),
  };
}
