interface RemovalImpact {
  liveListings: number;
  resellers: number;
  openOrders: number;
  forGood: boolean;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function listingsLine(impact: RemovalImpact): string {
  if (impact.liveListings <= 0) {
    return "Nenhum anúncio dele está no ar agora.";
  }
  const listings = `${impact.liveListings} ${plural(impact.liveListings, "anúncio", "anúncios")}`;
  const resellers = `${impact.resellers} ${plural(impact.resellers, "revendedor", "revendedores")}`;
  const verb = plural(impact.liveListings, "será pausado", "serão pausados");
  return `${listings} de ${resellers} ${verb} no marketplace, e cada revendedor recebe o aviso.`;
}

function ordersLine(openOrders: number): string | null {
  if (openOrders <= 0) {
    return null;
  }
  const orders = `${openOrders} ${plural(openOrders, "pedido", "pedidos")}`;
  return `Você ainda tem ${orders} dele para enviar: ${plural(openOrders, "ele continua", "eles continuam")} normalmente.`;
}

/** The confirmation before the supplier deletes a product, spelling out what it touches. */
export function removalConsequence(impact: RemovalImpact, name: string): string {
  if (impact.forGood) {
    return `"${name}" será apagado de vez, com os dados e as fotos. Nenhum revendedor publicou nem vendeu, então ninguém é afetado. Não dá para desfazer.`;
  }
  return [
    `"${name}" sai da sua lista de produtos e para de ser vendido.`,
    listingsLine(impact),
    ordersLine(impact.openOrders),
    'Dá para desfazer em "Excluídos", no fim desta página.',
  ]
    .filter((line) => line !== null)
    .join(" ");
}

/** The toast after the delete. */
export function removalDoneMessage(result: { kept: boolean; pausedTargets: number }): string {
  if (result.kept) {
    return keptMessage(result.pausedTargets);
  }
  return "Produto apagado";
}

function keptMessage(pausedTargets: number): string {
  if (pausedTargets <= 0) {
    return "Produto excluído";
  }
  const paused = pausedTargets === 1 ? "1 anúncio pausado" : `${pausedTargets} anúncios pausados`;
  return `Produto excluído · ${paused}`;
}
