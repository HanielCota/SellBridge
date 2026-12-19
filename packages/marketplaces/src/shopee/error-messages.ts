import type { RefusalFixer } from "@sellbridge/shared/refusal-fixers";
import { bareShopeeErrorName } from "./error-name.ts";

/**
 * Shopee refusals in the reseller's words: what happened, then what to do. The error names come
 * from the common errors of the v2 API reference (read on 2026-11-18). Some errors, such as
 * `product.error_busi`, cover many problems, so their `message` picks the explanation. An error
 * not listed here gets a plain sentence; Shopee's words and the error name stay in the refusal
 * log (Problemas, Registros), never in the reseller's text (owner decision of 2026-12-07).
 */

/** A refusal of SellBridge's own access to Shopee: the team fixes it, not the reseller. */
const OUR_ACCESS_PROBLEM =
  "Problema do nosso lado com a Shopee, já estamos vendo. Depois é só clicar em Tentar de novo.";

/** A passing Shopee error with no explanation here; the team reads the original in Problemas. */
const SHOPEE_UNKNOWN_REFUSAL = "A Shopee não aceitou. Tente de novo daqui a pouco.";

/**
 * A final Shopee refusal with no explanation here: the same listing gets the same answer, so the
 * reseller goes to support, where the team reads Shopee's own words.
 */
export const SHOPEE_FINAL_UNKNOWN_REFUSAL =
  "A Shopee recusou este anúncio, e tentar de novo sem mudar nada não resolve. Chame o suporte: a equipe vê o motivo exato da Shopee e te diz o que mudar.";

const SHOPEE_NO_ANSWER = "A Shopee não respondeu. Tente de novo daqui a pouco.";

const SHOPEE_KYC_REQUIRED =
  "Falta terminar seu cadastro de vendedor na Shopee. Termine na Central do Vendedor e conecte a loja de novo.";

/** Statuses at or above it are Shopee failing, not refusing what was sent. */
const SERVER_FAILURE_STATUS = 500;

const KNOWN_MESSAGES: Readonly<Record<string, string>> = {
  error_sign: OUR_ACCESS_PROBLEM,
  invalid_partner_id: OUR_ACCESS_PROBLEM,
  error_partner_key_expired: OUR_ACCESS_PROBLEM,
  error_api_permission: OUR_ACCESS_PROBLEM,
  error_api_call_restricted: OUR_ACCESS_PROBLEM,
  source_ip_undeclared: OUR_ACCESS_PROBLEM,
  error_rate_limit: "A Shopee pediu para esperar um pouco. Tentaremos de novo em alguns minutos.",
  error_limit: "A Shopee atingiu o limite de chamadas do dia. Tentaremos de novo mais tarde.",
  error_kyc_auth: SHOPEE_KYC_REQUIRED,
  error_bad_gateway: SHOPEE_NO_ANSWER,
  // v2.product.update_price: "Update price failed, please try later." (a Shopee-side failure).
  error_update_price_fail:
    "O preço novo ainda não chegou à Shopee: ela pediu para tentar mais tarde. Até lá, o anúncio na Shopee continua com o preço antigo. O SellBridge tenta de novo sozinho.",
  shop_banned:
    "A loja está bloqueada na Shopee. Resolva o bloqueio na Central do Vendedor e conecte a loja de novo.",
  // v2.product.add_item: "Item published item count reaches limit." (read on 2026-12-07).
  error_reach_shop_item_limit:
    "Sua loja atingiu o limite de anúncios da Shopee. Recarregue os Créditos de Anúncios ou libere espaço na Central do Vendedor da Shopee e clique em Tentar de novo.",
};

/**
 * add_item refused with "Item status error" while the Seller Centre of the same shops said
 * "Créditos de Anúncios insuficientes" (2026-12-07). The reference documents no listing-credit
 * error; the owner chose to name this cause directly (2026-12-07).
 */
export const SHOPEE_SHOP_CANNOT_LIST_MESSAGE =
  "Sua loja está sem Créditos de Anúncios na Shopee. Recarregue na Central do Vendedor da Shopee e clique em Tentar de novo.";

/**
 * Shopee refuses every change to an item it banned, deleted or holds for review
 * ("... the product <id> status is abnormal"). Trying again cannot help until the seller fixes it.
 */
const ITEM_ABNORMAL_PATTERN = /status is abnormal/i;

export const SHOPEE_ITEM_BLOCKED_MESSAGE =
  "A Shopee bloqueou este anúncio (banido, apagado ou em análise) e não aceita mudanças nele. Resolva na Central do Vendedor da Shopee; o SellBridge volta a atualizar o anúncio sozinho depois.";

/**
 * Right after `add_item`, Shopee may refuse the variations with "The item is still being created.
 * Please wait 5 seconds before creating variation." (product.error_busi). `variations.ts` knows
 * the refusal by this message and sends again, so it must stay unique to this case.
 */
export const SHOPEE_ITEM_STILL_BEING_CREATED_MESSAGE =
  "A Shopee ainda está criando este anúncio. O SellBridge tenta de novo sozinho.";

/**
 * BR tax fields add_item may call mandatory ("MEASURE_UNIT is mandatory, please check.", seen on
 * 2026-12-19): they come from the supplier's fiscal data, so the supplier fixes them.
 */
const MANDATORY_TAX_FIELDS: Readonly<Record<string, string>> = {
  MEASURE_UNIT: "a unidade de medida",
  NCM: "o NCM",
  ORIGIN: "a origem",
  CEST: "o CEST",
};

function mandatoryTaxFieldTexts() {
  return Object.entries(MANDATORY_TAX_FIELDS).map(([field, name]) => ({
    pattern: new RegExp(`\\b${field}\\b.*\\bmandatory\\b`, "i"),
    explanation: `Falta ${name} do produto nos dados fiscais do cadastro do fornecedor.`,
    fixedBy: "supplier" as const,
  }));
}

/** Refusals told apart by Shopee's `message`, seen in production answers to `add_item`. */
const KNOWN_TEXTS: readonly {
  readonly pattern: RegExp;
  readonly explanation: string;
  readonly fixedBy: RefusalFixer | null;
}[] = [
  { pattern: ITEM_ABNORMAL_PATTERN, explanation: SHOPEE_ITEM_BLOCKED_MESSAGE, fixedBy: null },
  {
    pattern: /still being created/i,
    explanation: SHOPEE_ITEM_STILL_BEING_CREATED_MESSAGE,
    fixedBy: null,
  },
  {
    pattern: /CEST of NCM/i,
    explanation: "Falta o CEST no cadastro do fornecedor.",
    fixedBy: "supplier",
  },
  {
    pattern: /\bKYC not pass\b/i,
    explanation: SHOPEE_KYC_REQUIRED,
    fixedBy: null,
  },
  {
    pattern: /attribute info is invalid.*category related attributes/i,
    explanation:
      "A Shopee recusou um valor da ficha técnica. Revise as características do produto exigidas pela categoria e publique de novo.",
    fixedBy: null,
  },
  {
    // Shopee's duplicate listing rule compares a new item with the items already in the shop.
    pattern: /duplicates another in your shop/i,
    explanation:
      "A Shopee recusou porque a sua loja já tem um anúncio igual a este. Apague o anúncio repetido na Central do Vendedor da Shopee ou mude o título aqui, e publique de novo.",
    fixedBy: "title",
  },
  ...mandatoryTaxFieldTexts(),
];

/** Who has to act on a Shopee refusal, told apart by its `message`; null when no one named. */
export function shopeeFixedBy(error: string, message: string): RefusalFixer | null {
  if (Object.hasOwn(KNOWN_MESSAGES, bareShopeeErrorName(error))) {
    return null;
  }
  return KNOWN_TEXTS.find((text) => text.pattern.test(message))?.fixedBy ?? null;
}

function knownExplanation(error: string, message: string): string | undefined {
  const bare = bareShopeeErrorName(error);
  const known = Object.hasOwn(KNOWN_MESSAGES, bare) ? KNOWN_MESSAGES[bare] : undefined;
  if (known !== undefined) {
    return known;
  }
  return KNOWN_TEXTS.find((text) => text.pattern.test(message))?.explanation;
}

/**
 * The refusal of a Shopee `error` and `message` in Portuguese, never in Shopee's words. An
 * unknown refusal tells the reseller to try again only when it is `retryable`.
 */
export function explainShopeeError(
  error: string,
  message: string,
  httpStatus: number,
  retryable: boolean,
): string {
  const known = knownExplanation(error, message);
  if (known !== undefined) {
    return known;
  }
  if (error.trim() === "" || httpStatus >= SERVER_FAILURE_STATUS) {
    return SHOPEE_NO_ANSWER;
  }
  if (retryable) {
    return SHOPEE_UNKNOWN_REFUSAL;
  }
  return SHOPEE_FINAL_UNKNOWN_REFUSAL;
}
