import { formatCents } from "@sellbridge/shared/money";
import type { RefusalFixer } from "@sellbridge/shared/refusal-fixers";
import { z } from "zod";
import { errorBodySchema } from "./schemas.ts";

/**
 * Mercado Livre's refusals in the reseller's words: what happened, then what to do. The codes
 * are the ones of the official "Validações" table (developers.mercadolivre.com.br/pt_br/validacoes,
 * read on 2026-10-15). A code it does not list gets a plain sentence without the code; the code and
 * the marketplace's own words only go to the log (`client.ts`, decided on 2026-10-25), which the
 * team reads in Problemas and Registros (owner decision of 2026-12-07).
 */

const causeSchema = z.object({
  type: z.string().max(40).optional(),
  code: z.string().max(200).optional(),
  message: z.string().max(2000).optional(),
});

const causesSchema = z.array(causeSchema.passthrough()).max(100);

type MercadoLivreCause = z.infer<typeof causeSchema>;

/** How many blocking errors one message names: more would bury the first under the rest. */
const SHOWN_ERRORS = 2;

const UNEXPLAINED_REFUSAL = "O Mercado Livre não aceitou este anúncio. Já estamos vendo o motivo.";
const GENERIC_REFUSAL = "O Mercado Livre não aceitou. Tente de novo daqui a pouco.";
const NO_ANSWER = "O Mercado Livre não respondeu. Tente de novo daqui a pouco.";

/** Statuses at or above it are Mercado Livre failing, not refusing what was sent. */
const SERVER_FAILURE_STATUS = 500;
const TOO_MANY_REQUESTS_STATUS = 429;

const AGAIN = "e publique de novo.";

/** "[BRAND, MODEL]" in the marketplace's message, as "BRAND, MODEL". */
function bracketed(message: string | undefined): string | null {
  const match = /\[([^\]]+)\]/.exec(message ?? "");
  return match?.[1]?.trim() ?? null;
}

function missingAttributes(cause: MercadoLivreCause): string {
  const attributes = bracketed(cause.message);
  if (attributes === null) {
    return "Faltam dados da ficha técnica no cadastro do fornecedor.";
  }
  return `Falta no cadastro do fornecedor: ${attributes}.`;
}

function invalidPrice(cause: MercadoLivreCause): string {
  const minimum = /minimum price of ([\d.]+)/.exec(cause.message ?? "")?.[1];
  if (minimum === undefined) {
    return `O preço está fora do que o Mercado Livre aceita. Ajuste o preço ${AGAIN}`;
  }
  const minimumCents = Math.round(Number(minimum) * 100);
  return `O Mercado Livre pede preço mínimo de ${formatCents(minimumCents)} nesta categoria. Aumente o preço ${AGAIN}`;
}

const GTIN_REFUSED = "O código de barras (GTIN) do cadastro do fornecedor não foi aceito.";
const PICTURE_UNREACHABLE =
  "O Mercado Livre não conseguiu baixar uma das fotos. Clique em Tentar de novo daqui a pouco.";
const LONG_ATTRIBUTE = "Um campo da ficha técnica do cadastro do fornecedor é longo demais.";

function invalidAttributeValue(cause: MercadoLivreCause): string {
  const attributes = bracketed(cause.message);
  if (attributes === null) {
    return "Um campo da ficha técnica do cadastro do fornecedor tem um valor que o Mercado Livre não aceita nesta categoria.";
  }
  return `O Mercado Livre não aceita o valor preenchido no cadastro do fornecedor em: ${attributes}.`;
}

/**
 * Seen in production since 2026-12-07 on stock and price updates, always together: Mercado Livre
 * locks price and stock while it reviews the item, or while it has bids.
 */
const NOT_MODIFIABLE =
  "O Mercado Livre não deixa mudar o preço ou o estoque deste anúncio agora. Confira o anúncio no Mercado Livre; o SellBridge tenta de novo sozinho.";

export const DESCRIPTION_NOT_PLAIN_TEXT =
  "A descrição tem caracteres que o Mercado Livre não aceita (emojis, HTML ou símbolos especiais). Já estamos vendo para deixar só texto.";

/**
 * A fashion item needs a size chart of the seller's account (see `size-chart.ts`). Until the
 * supplier can fill the measures, the reseller creates the chart on Mercado Livre.
 */
export const SIZE_CHART_MISSING =
  "Este produto de moda precisa de uma tabela de medidas no Mercado Livre, e sua conta ainda não tem uma que sirva para ele (mesma marca, gênero e tamanho). Crie a tabela de medidas no Mercado Livre e publique de novo.";

/**
 * Package refusals, from the "Atributos de Dimensões do Pacote" section of the official
 * "Atributos" page (developers.mercadolivre.com.br/pt_br/atributos, read on 2026-11-16).
 */
const PACKAGE_EXPLANATIONS: Readonly<Record<string, () => string>> = {
  "item.attribute.missing.seller.package.dimensions": () =>
    "Faltam o peso ou as medidas da caixa no cadastro do fornecedor.",
  "item.attribute.invalid.format.seller.package.dimensions": () =>
    "O peso ou as medidas da caixa estão num formato errado no cadastro do fornecedor.",
  "item.attribute.invalid.seller.package.dimensions": () =>
    "O peso ou as medidas da caixa no cadastro do fornecedor parecem errados.",
};

const EXPLANATIONS: Readonly<Record<string, (cause: MercadoLivreCause) => string>> = {
  ...PACKAGE_EXPLANATIONS,
  "item.attributes.missing_required": missingAttributes,
  "item.attribute.missing_conditional_required": missingAttributes,
  "item.attribute.missing_catalog_required": () =>
    "Falta um campo da ficha técnica no cadastro do fornecedor.",
  "item.price.invalid": invalidPrice,
  "item.pictures.invalid_size": () =>
    "As fotos do cadastro do fornecedor são pequenas demais (mínimo de 500 pixels de lado).",
  "item.pictures.max": () =>
    "O cadastro do fornecedor tem mais fotos do que o Mercado Livre aceita nesta categoria.",
  "item.pictures.picture_not_found": () => PICTURE_UNREACHABLE,
  "item.pictures.unavailable": () => PICTURE_UNREACHABLE,
  "item.listing_type_id.requiresPictures": () => "Faltam fotos no cadastro do fornecedor.",
  "item.title.minimum_length": () =>
    `O título é curto demais para o Mercado Livre. Inclua mais características do produto no título ${AGAIN}`,
  "invalid.title.gender": () =>
    `O título fala de um gênero diferente do informado na ficha do produto. Ajuste o título ${AGAIN}`,
  "missing.fashion_grid.grid_id.values": () => SIZE_CHART_MISSING,
  "item.description.type.invalid": () => DESCRIPTION_NOT_PLAIN_TEXT,
  "item.descriptions.length_exceeded": () =>
    `A descrição passou do limite de caracteres do Mercado Livre. Encurte a descrição ${AGAIN}`,
  "item.attributes.invalid_length": () => LONG_ATTRIBUTE,
  "item.attribute.values.name.invalid": () => LONG_ATTRIBUTE,
  "item.category_id.invalid": () =>
    "O Mercado Livre não aceita este produto na categoria escolhida. Já estamos vendo a categoria certa.",
  "moderations.seller.not_authorized": () =>
    `Sua conta do Mercado Livre não está autorizada a vender esta marca nesta categoria. Valide a marca no Mercado Livre (Vendas > Preferências de vendas > Validações) ${AGAIN}`,
  "item.attribute.product_identifier.invalid": () => GTIN_REFUSED,
  "item.attribute.product_identifier.invalid_format": () => GTIN_REFUSED,
  "item.attribute.invalid_product_identifier": () => GTIN_REFUSED,
  "item.attribute.gtin_invalid_domain": () => GTIN_REFUSED,
  "item.attribute.gtin_invalid_brand": () => GTIN_REFUSED,
  "invalid.item.attribute.values": invalidAttributeValue,
  "item.price.not_modifiable": () => NOT_MODIFIABLE,
  field_not_updatable: () => NOT_MODIFIABLE,
};

/** Refusals of the supplier's product data: only the supplier can correct them. */
const SUPPLIER_CODES: ReadonlySet<string> = new Set([
  ...Object.keys(PACKAGE_EXPLANATIONS),
  "item.attributes.missing_required",
  "item.attribute.missing_conditional_required",
  "item.attribute.missing_catalog_required",
  "item.pictures.invalid_size",
  "item.pictures.max",
  "item.listing_type_id.requiresPictures",
  "item.attributes.invalid_length",
  "item.attribute.values.name.invalid",
  "item.attribute.product_identifier.invalid",
  "item.attribute.product_identifier.invalid_format",
  "item.attribute.invalid_product_identifier",
  "item.attribute.gtin_invalid_domain",
  "item.attribute.gtin_invalid_brand",
  "invalid.item.attribute.values",
]);

/** Refusals of the title the reseller writes. */
const TITLE_CODES: ReadonlySet<string> = new Set([
  "item.title.minimum_length",
  "invalid.title.gender",
]);

function causeFixedBy(cause: MercadoLivreCause): RefusalFixer | null {
  const code = cause.code ?? "";
  if (SUPPLIER_CODES.has(code)) {
    return "supplier";
  }
  if (TITLE_CODES.has(code)) {
    return "title";
  }
  return null;
}

/** Who has to act on a refusal: the first shown cause that names one, else null. */
export function mercadoLivreFixedBy(body: unknown): RefusalFixer | null {
  if (itemStateRefusal(body) !== null) {
    return null;
  }
  const shown = blockingCauses(body).slice(0, SHOWN_ERRORS);
  return shown.map(causeFixedBy).find((fixer) => fixer !== null) ?? null;
}

function explainCause(cause: MercadoLivreCause): string {
  const explain = cause.code === undefined ? undefined : EXPLANATIONS[cause.code];
  if (explain === undefined) {
    return UNEXPLAINED_REFUSAL;
  }
  return explain(cause);
}

/** Shown when the item was closed or deleted on Mercado Livre: it can never sell again. */
export const LISTING_ENDED_MESSAGE =
  "Este anúncio foi encerrado ou excluído no Mercado Livre e não vende mais. Para vender de novo, clique em Tentar de novo: o SellBridge cria um anúncio novo.";

/** Shown when the seller (or Mercado Livre) deleted the item: it can never sell again. */
export const ITEM_DELETED_MESSAGE =
  "Este anúncio foi excluído no Mercado Livre e saiu do ar. Para vender de novo, clique em Tentar de novo: o SellBridge cria um anúncio novo.";

/** Shown when the item was closed on Mercado Livre without being deleted. */
export const ITEM_CLOSED_MESSAGE =
  "Este anúncio foi encerrado no Mercado Livre e saiu do ar. Para vender de novo, clique em Tentar de novo: o SellBridge cria um anúncio novo.";

const ITEM_NOT_OPEN_MESSAGE =
  "O Mercado Livre só aceita mudanças em anúncios ativos ou pausados, e este não está assim agora (pode ter sido encerrado, excluído ou estar em revisão). Confira o anúncio no Mercado Livre.";

/** Mercado Livre reviews the item and refuses every change until it ends; the sync retries. */
const ITEM_UNDER_REVIEW_MESSAGE =
  "O Mercado Livre está revisando este anúncio e não aceita mudanças de preço ou estoque até terminar. Abra o anúncio no Mercado Livre e veja se ele pede alguma correção. O SellBridge tenta de novo sozinho.";

/**
 * An update of a closed item is refused with a generic validation error whose message carries
 * the item's state, e.g. "Cannot update item MLB1 [status:closed, has_bids:false]" (seen in
 * production on 2026-11-12, with causes item.price.not_modifiable and field_not_updatable).
 */
const CLOSED_ITEM_REFUSAL = /\[status:closed\b/;

/** "Cannot update item MLB1 [status:under_review, has_bids:false]", seen 2026-12-07 to 2026-12-17. */
const UNDER_REVIEW_REFUSAL = /\[status:under_review\b/;

/** A refusal about the item's state rather than the data sent; null for any other refusal. */
function itemStateRefusal(body: unknown): string | null {
  const parsed = errorBodySchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  if (CLOSED_ITEM_REFUSAL.test(parsed.data.message ?? "")) {
    return LISTING_ENDED_MESSAGE;
  }
  if (UNDER_REVIEW_REFUSAL.test(parsed.data.message ?? "")) {
    return ITEM_UNDER_REVIEW_MESSAGE;
  }
  if (parsed.data.error === "item.status.invalid") {
    return ITEM_NOT_OPEN_MESSAGE;
  }
  return null;
}

/** The blocking causes of a refusal: warnings are informative and never reach the reseller. */
export function blockingCauses(body: unknown): MercadoLivreCause[] {
  const parsed = errorBodySchema.safeParse(body);
  if (!parsed.success) {
    return [];
  }
  const causes = causesSchema.safeParse(parsed.data.cause);
  if (!causes.success) {
    return [];
  }
  return causes.data.filter((cause) => cause.type === "error");
}

/** "Permissões funcionais", read on 2026-12-07: the app lacks the permission for the resource. */
const POLICY_REFUSAL_CODE = "PA_UNAUTHORIZED_RESULT_FROM_POLICIES";

// Neutral on purpose: the reseller gets an action, the diagnosis goes to Problemas (07/12/2026).
const POLICY_REFUSAL_MESSAGE =
  "O Mercado Livre não autorizou esta consulta para a sua loja. Conecte a loja de novo em Lojas. Se continuar, fale com o Suporte.";

/** Whether Mercado Livre refused for a functional permission the app lacks. */
export function isMercadoLivrePolicyRefusal(body: unknown): boolean {
  const parsed = errorBodySchema.safeParse(body);
  return parsed.success && parsed.data.code === POLICY_REFUSAL_CODE;
}

/**
 * Shown when the store's account has no Mercado Envios 2: Mercado Livre enables it per account
 * (developers.mercadolivre.com.br/pt_br/mercado-envios-2, read 07/12/2026), only the seller can.
 */
export const MERCADO_ENVIOS_OFF_MESSAGE =
  "A sua conta do Mercado Livre está sem o Mercado Envios ativado. Entre no Mercado Livre com a conta desta loja, ative o Mercado Envios em envios.mercadolivre.com.br e volte aqui.";

/** Seen in production on 2026-12-06 on `shipping_options/free`: "user 123 does Not have me2 enabled". */
const MERCADO_ENVIOS_OFF_REFUSAL = /does not have me2 enabled/i;

function isMercadoEnviosOffRefusal(body: unknown): boolean {
  const parsed = errorBodySchema.safeParse(body);
  return parsed.success && MERCADO_ENVIOS_OFF_REFUSAL.test(parsed.data.message ?? "");
}

/** The message a refusal reaches the reseller with (and the listing card shows). */
export function explainMercadoLivreError(body: unknown, status: number): string {
  if (isMercadoLivrePolicyRefusal(body)) {
    return POLICY_REFUSAL_MESSAGE;
  }
  const stateRefusal = itemStateRefusal(body);
  if (stateRefusal !== null) {
    return stateRefusal;
  }
  if (isMercadoEnviosOffRefusal(body)) {
    return MERCADO_ENVIOS_OFF_MESSAGE;
  }
  const blocking = blockingCauses(body);
  if (blocking.length > 0) {
    // Two unexplained causes give the same sentence; it is said once.
    const explanations = new Set(blocking.slice(0, SHOWN_ERRORS).map(explainCause));
    return [...explanations].join(" ");
  }
  if (status >= SERVER_FAILURE_STATUS || status === TOO_MANY_REQUESTS_STATUS) {
    return NO_ANSWER;
  }
  return GENERIC_REFUSAL;
}
