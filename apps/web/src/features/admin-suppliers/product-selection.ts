/** The few fields a picked product keeps while the team moves between pages. */
export interface PickedProduct {
  id: string;
  title: string;
  reviewStatus: "draft" | "in_review" | "approved" | "rejected";
}

export type ProductPicks = ReadonlyMap<string, PickedProduct>;

export function togglePick(picks: ProductPicks, product: PickedProduct): ProductPicks {
  const next = new Map(picks);
  if (next.has(product.id)) {
    next.delete(product.id);
    return next;
  }
  next.set(product.id, product);
  return next;
}

/** "Selecionar todos desta página": the page joins (or leaves) what other pages already hold. */
export function togglePage(
  picks: ProductPicks,
  page: readonly PickedProduct[],
  checked: boolean,
): ProductPicks {
  const next = new Map(picks);
  for (const product of page) {
    if (checked) {
      next.set(product.id, product);
      continue;
    }
    next.delete(product.id);
  }
  return next;
}

export function pickedDrafts(picks: ProductPicks): PickedProduct[] {
  return [...picks.values()].filter((product) => product.reviewStatus === "draft");
}

function products(count: number): string {
  return `${count} ${count === 1 ? "produto" : "produtos"}`;
}

/** The notice after "Publicar": what went on sale, and how many stayed drafts. */
export function publishOutcomeMessage(published: number, refused: number): string {
  if (refused === 0) {
    return `${products(published)} ${published === 1 ? "publicado" : "publicados"}`;
  }
  const stayed = `${products(refused)} ${refused === 1 ? "ficou" : "ficaram"} em rascunho`;
  if (published === 0) {
    return `Nada publicado: ${stayed}. Veja o motivo de cada um abaixo.`;
  }
  return `${products(published)} ${published === 1 ? "publicado" : "publicados"}; ${stayed}. Veja o motivo abaixo.`;
}

/** What a bulk action hands back to the list: what was done and what stayed, with reasons. */
export interface BatchResult {
  done: readonly string[];
  refused: readonly { productId: string; reason: string }[];
}

/** The refused products by name, for the notice under the bar; a product off this page too. */
export function refusedWithTitles(
  picks: ProductPicks,
  refused: BatchResult["refused"],
): { title: string; reason: string }[] {
  return refused.map((item) => ({
    title: picks.get(item.productId)?.title ?? "Produto",
    reason: item.reason,
  }));
}
