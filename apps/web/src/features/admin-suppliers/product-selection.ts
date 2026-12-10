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

/** The notice after "Excluir": what is gone for good, what was kept, and the paused listings. */
export function removalOutcomeMessage(result: {
  deleted: number;
  hidden: number;
  pausedTargets: number;
  refused: number;
}): string {
  const parts: string[] = [];
  if (result.deleted > 0) {
    parts.push(
      `${products(result.deleted)} ${result.deleted === 1 ? "apagado" : "apagados"} de vez`,
    );
  }
  if (result.hidden > 0) {
    parts.push(`${products(result.hidden)} em Excluídos`);
  }
  if (result.pausedTargets > 0) {
    parts.push(
      result.pausedTargets === 1
        ? "1 anúncio pausado"
        : `${result.pausedTargets} anúncios pausados`,
    );
  }
  if (result.refused > 0) {
    parts.push(`${products(result.refused)} sem mudança, veja o motivo abaixo`);
  }
  return parts.length === 0 ? "Nada foi excluído" : parts.join(" · ");
}

/** What "Excluir" does, written before the team confirms. */
export function removalConsequence(count: number): string {
  if (count === 1) {
    return 'O produto sai do catálogo do fornecedor e dos revendedores. Se nenhum revendedor anunciou nem vendeu, ele é apagado de vez, sem volta. Se já foi anunciado ou vendido, fica desativado, os anúncios dele são pausados e os pedidos continuam como estão; ele vai para "Excluídos", onde dá para restaurar.';
  }
  return `Os ${count} produtos saem do catálogo do fornecedor e dos revendedores. Os que nenhum revendedor anunciou nem vendeu são apagados de vez, sem volta. Os que já foram anunciados ou vendidos ficam desativados, os anúncios deles são pausados e os pedidos continuam como estão; esses vão para "Excluídos", onde dá para restaurar.`;
}
