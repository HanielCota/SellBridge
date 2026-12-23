import { formatRelativeTime } from "@/lib/relative-time";

/** Where a preview's Mercado Livre numbers came from, as the server read them. */
export interface RatesSource {
  liveCommission: boolean;
  liveShipping: boolean;
  /** ISO 8601; null when nothing came from Mercado Livre. */
  readAt: string | null;
  /** A store has no Mercado Envios, so its shipping cannot be read until the seller turns it on. */
  mercadoEnviosOff?: boolean;
}

const ESTIMATE_NOTE =
  "Estimativa: a comissão depende da categoria do anúncio, e o frete, do peso do produto e da reputação da loja.";

const MERCADO_ENVIOS_OFF_NOTE =
  "O frete é estimado pelo peso do produto: a sua conta do Mercado Livre está sem o Mercado Envios ativado. Para ver o frete real, entre no Mercado Livre com a conta da loja e ative o Mercado Envios em envios.mercadolivre.com.br.";

/**
 * Whether a profit preview still rests on an estimated fee: Mercado Livre answers the commission
 * and the shipping apart, and may answer only one of them, or none.
 */
export function hasEstimatedFees(
  source: RatesSource | null,
  weightGrams: number | null | undefined,
): boolean {
  if (source === null || missingWeightNote(weightGrams) !== null) {
    return true;
  }
  return [source.liveCommission, source.liveShipping].includes(false);
}

/** The line under a profit preview saying how sure its fees are, in the reseller's words. */
export function ratesNote(source: RatesSource | null, now: Date = new Date()): string {
  if (source !== null && source.mercadoEnviosOff === true) {
    return mercadoEnviosOffNote(source, now);
  }
  if (source === null || source.readAt === null) {
    return ESTIMATE_NOTE;
  }
  const when = formatRelativeTime(new Date(source.readAt), now);
  if (source.liveCommission && source.liveShipping) {
    return `Comissão e frete da sua loja no Mercado Livre, consultados ${when}.`;
  }
  if (source.liveCommission) {
    return `Comissão da sua loja no Mercado Livre, consultada ${when}. O frete é estimado pelo peso do produto: faltam as medidas da embalagem ou o Mercado Livre não respondeu.`;
  }
  if (source.liveShipping) {
    return `Frete da sua loja no Mercado Livre, consultado ${when}. A comissão é estimada: falta a categoria do produto no Mercado Livre ou ele não respondeu.`;
  }
  return ESTIMATE_NOTE;
}

/**
 * The line under a profit preview when the product has no weight: shipping is priced as a
 * package of up to 0,5 kg (`DEFAULT_PRODUCT_WEIGHT_GRAMS`), which may be cheaper than the real one.
 * Null when the weight is known.
 */
export function missingWeightNote(weightGrams: number | null | undefined): string | null {
  if (weightGrams !== null && weightGrams !== undefined && weightGrams > 0) {
    return null;
  }
  return "O peso do produto não foi informado: o frete foi estimado para um pacote de até 0,5 kg e pode sair mais caro.";
}

function mercadoEnviosOffNote(source: RatesSource, now: Date): string {
  if (source.readAt !== null && source.liveCommission) {
    const when = formatRelativeTime(new Date(source.readAt), now);
    return `Comissão da sua loja no Mercado Livre, consultada ${when}. ${MERCADO_ENVIOS_OFF_NOTE}`;
  }
  return MERCADO_ENVIOS_OFF_NOTE;
}
