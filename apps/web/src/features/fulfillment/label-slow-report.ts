import {
  hasMarketplaceCause,
  LABEL_WAIT_STEP_CAUSES,
  marketplaceIssues,
} from "@sellbridge/marketplaces";

const SLOW_LABEL_REASONS = [
  {
    cause: LABEL_WAIT_STEP_CAUSES.tracking_number,
    reason:
      "Uma etiqueta da Shopee esperou 10 minutos: a Shopee ainda não deu o código de rastreio do pedido",
  },
  {
    cause: LABEL_WAIT_STEP_CAUSES.document_processing,
    reason:
      "Uma etiqueta da Shopee esperou 10 minutos: a Shopee não terminou de montar o arquivo da etiqueta",
  },
] as const;

const SLOW_LABEL_DEFAULT_REASON =
  "Uma etiqueta esperou 10 minutos e o marketplace ainda não a liberou";

/**
 * What support reads in Problemas about a label still not released after the last automatic
 * check: the step it waits on and the marketplace's own words, when it gave any.
 */
export function slowLabelReport(error: unknown): {
  reason: string;
  marketplaceAnswer: string | null;
} {
  const step = SLOW_LABEL_REASONS.find(({ cause }) => hasMarketplaceCause(error, cause));
  return {
    reason: step?.reason ?? SLOW_LABEL_DEFAULT_REASON,
    marketplaceAnswer: marketplaceIssues(error)[0] ?? null,
  };
}
