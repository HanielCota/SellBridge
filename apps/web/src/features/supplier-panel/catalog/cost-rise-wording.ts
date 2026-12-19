import { formatCents } from "@sellbridge/shared/money";
import type { CostRiseNotice } from "./draft-autosaver";

/** What the supplier reads before saving a cost that puts resellers' listings at a loss. */
export interface CostRiseWording {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
}

function countOf(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

export function costRiseWording(notice: CostRiseNotice): CostRiseWording {
  const listings = countOf(notice.listings, "anúncio", "anúncios");
  const resellers = countOf(notice.resellers, "revendedora", "revendedoras");
  const cost = formatCents(notice.costCents);
  const verb = notice.listings === 1 ? "passa" : "passam";
  const stop = notice.listings === 1 ? "Ele para" : "Eles param";
  const whoFixes =
    notice.resellers === 1
      ? "a revendedora ajustar o preço, e ela recebe"
      : "cada revendedora ajustar o preço, e elas recebem";
  return {
    title: `${listings} ${verb} a dar prejuízo`,
    description: `Com o custo de ${cost}, ${listings} de ${resellers} ${verb} a dar prejuízo a cada venda. ${stop} de vender até ${whoFixes} um aviso no SellBridge e por e-mail.`,
    confirmLabel: `Salvar custo de ${cost}`,
    cancelLabel: `Voltar para ${formatCents(notice.previousCostCents)}`,
  };
}
