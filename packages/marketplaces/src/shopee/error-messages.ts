import type { RefusalFixer } from "@sellbridge/shared/refusal-fixers";
import { bareShopeeErrorName } from "./error-name.ts";

/**
 * Shopee refusals in the reseller's words: what happened, then what to do. The error names come
 * from the common errors of the v2 API reference (read on 2026-11-18). Some errors, such as
 * `product.error_busi`, cover many problems, so their `message` picks the explanation. An error
 * not listed here gets Shopee's own words, cleaned, plus its name for support.
 */

const SUPPORT = "Fale com o suporte do SellBridge.";
const SHOPEE_TEXT_LENGTH = 160;

const KNOWN_MESSAGES: Readonly<Record<string, string>> = {
  error_sign: `A Shopee recusou a assinatura do SellBridge. ${SUPPORT}`,
  invalid_partner_id: `A Shopee não reconheceu o aplicativo do SellBridge. ${SUPPORT}`,
  error_partner_key_expired: `A chave do aplicativo do SellBridge na Shopee venceu. ${SUPPORT}`,
  error_api_permission: `O SellBridge ainda não tem permissão na Shopee para esta ação. ${SUPPORT}`,
  error_api_call_restricted: `A Shopee restringiu o aplicativo do SellBridge. ${SUPPORT}`,
  source_ip_undeclared: `A Shopee bloqueou o endereço do servidor do SellBridge. ${SUPPORT}`,
  error_rate_limit: "A Shopee pediu para esperar um pouco. Tentaremos de novo em alguns minutos.",
  error_limit: "A Shopee atingiu o limite de chamadas do dia. Tentaremos de novo mais tarde.",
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

/** Refusals told apart by Shopee's `message`, seen in production answers to `add_item`. */
const KNOWN_TEXTS: readonly {
  readonly pattern: RegExp;
  readonly explanation: string;
  readonly fixedBy: RefusalFixer | null;
}[] = [
  { pattern: ITEM_ABNORMAL_PATTERN, explanation: SHOPEE_ITEM_BLOCKED_MESSAGE, fixedBy: null },
  {
    pattern: /CEST of NCM/i,
    explanation: "Falta o CEST no cadastro do fornecedor.",
    fixedBy: "supplier",
  },
  {
    // Shopee's duplicate listing rule compares a new item with the items already in the shop.
    pattern: /duplicates another in your shop/i,
    explanation:
      "A Shopee recusou porque a sua loja já tem um anúncio igual a este. Apague o anúncio repetido na Central do Vendedor da Shopee ou mude o título aqui, e publique de novo.",
    fixedBy: "title",
  },
];

/** Who has to act on a Shopee refusal, told apart by its `message`; null when no one named. */
export function shopeeFixedBy(error: string, message: string): RefusalFixer | null {
  if (Object.hasOwn(KNOWN_MESSAGES, bareShopeeErrorName(error))) {
    return null;
  }
  return KNOWN_TEXTS.find((text) => text.pattern.test(message))?.fixedBy ?? null;
}

/** Keeps only the characters an error name has, so the message never echoes arbitrary text. */
function errorName(error: string): string {
  return error.replace(/[^\w.]/g, "").slice(0, 60);
}

/** Shopee's own text without markup or unusual characters, short enough for a notice. */
function shopeeText(message: string): string {
  return message
    .replace(/<[^>]*>/g, " ")
    .replace(/[^\p{L}\p{N} .,:;()'/-]/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, SHOPEE_TEXT_LENGTH)
    .trim();
}

function knownExplanation(error: string, message: string): string | undefined {
  const bare = bareShopeeErrorName(error);
  const known = Object.hasOwn(KNOWN_MESSAGES, bare) ? KNOWN_MESSAGES[bare] : undefined;
  if (known !== undefined) {
    return known;
  }
  return KNOWN_TEXTS.find((text) => text.pattern.test(message))?.explanation;
}

/** The refusal of a Shopee `error` and `message` in Portuguese, or Shopee's words for support. */
export function explainShopeeError(error: string, message: string, httpStatus: number): string {
  const known = knownExplanation(error, message);
  if (known !== undefined) {
    return known;
  }
  const name = errorName(error);
  if (name === "") {
    return `A Shopee respondeu com um erro inesperado (HTTP ${httpStatus}). Tente de novo em alguns minutos.`;
  }
  const said = shopeeText(message);
  const code = `(código ${name}). Fale com o suporte do SellBridge informando esse código.`;
  if (said === "") {
    return `A Shopee recusou a operação ${code}`;
  }
  return `A Shopee recusou a operação e disse: "${said}" ${code}`;
}
