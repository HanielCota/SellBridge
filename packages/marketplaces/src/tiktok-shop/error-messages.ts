import type { RefusalFixer } from "@sellbridge/shared/refusal-fixers";

/**
 * TikTok Shop refusals in the reseller's words: what happened, then what to do. The codes come
 * from the "Common errors" page and the Errorcode table of each endpoint used (read on
 * 2026-11-13). A code not listed here gets a message naming it for support; TikTok's own words
 * only go to the log (`client.ts`), as with Mercado Livre.
 */

const AGAIN = "e publique de novo.";

const WEIGHT_REFUSED = "O peso da embalagem no cadastro do fornecedor parece errado.";
const PHOTO_SIZE_REFUSED =
  "Uma foto do cadastro do fornecedor está fora do tamanho aceito (de 300 a 4000 pixels de lado).";

const PRODUCT_MESSAGES: Readonly<Record<number, string>> = {
  12019006: `O TikTok Shop recusou a descrição do produto. Revise a descrição no cadastro ${AGAIN}`,
  12052013: `A descrição passou do limite de 10.000 caracteres do TikTok Shop. Encurte a descrição ${AGAIN}`,
  12052015: `O TikTok Shop exige uma descrição. Preencha a descrição do produto ${AGAIN}`,
  12019011: WEIGHT_REFUSED,
  12052006: WEIGHT_REFUSED,
  12052181: "Falta o peso da embalagem no cadastro do fornecedor.",
  12052028: "Faltam fotos no cadastro do fornecedor.",
  12052051: `O título passou do limite do TikTok Shop. Encurte o título ${AGAIN}`,
  12052931: `O TikTok Shop não aceita emojis nem símbolos especiais no título. Ajuste o título ${AGAIN}`,
  12052104:
    "Faltam dados obrigatórios desta categoria no TikTok Shop. Já estamos vendo para completar o cadastro.",
  12052105:
    "Esta categoria exige uma qualificação da loja no TikTok Shop. Envie a qualificação no Seller Center e publique de novo.",
  12019064: `O TikTok Shop não encontrou uma categoria para este título. Escreva o nome completo do produto no título ${AGAIN}`,
  12052912: `O produto não combina com a categoria principal da loja no TikTok Shop. Confira a categoria principal no Seller Center ${AGAIN}`,
  12052073: "O TikTok Shop recusou o preço. Confira o preço de venda do anúncio e tente de novo.",
  12052570:
    "O preço passou do limite do TikTok Shop. Confira o preço de venda do anúncio e tente de novo.",
  12052038:
    "O preço está travado por uma promoção ativa no TikTok Shop. Espere a promoção acabar para mudar o preço.",
  12019045:
    "O preço está travado no TikTok Shop. Espere a promoção ou a análise acabar para mudar o preço.",
  12052055: "O estoque precisa ficar entre 0 e 999.999 unidades no TikTok Shop.",
  12052115:
    "A loja não tem armazém cadastrado no TikTok Shop. Cadastre o endereço de envio no Seller Center e publique de novo.",
  12052097:
    "O armazém do anúncio não existe mais no TikTok Shop. Confira os armazéns no Seller Center e tente de novo.",
  12052093:
    "A loja atingiu o limite de anúncios do TikTok Shop. Espere o limite renovar ou encerre anúncios antigos.",
  12052032: "O anúncio não existe mais no TikTok Shop.",
  12052260: "O anúncio não existe mais no TikTok Shop.",
  12052048: "O anúncio não pertence a esta loja no TikTok Shop.",
  12052308:
    "O anúncio tem um recurso em andamento no TikTok Shop. Cancele o recurso no Seller Center para editar.",
  12038005: "Uma foto do cadastro do fornecedor passa de 10 MB.",
  12038004: "Uma foto do cadastro do fornecedor não é JPG, PNG nem WEBP.",
  12038014: PHOTO_SIZE_REFUSED,
  12019116: PHOTO_SIZE_REFUSED,
};

/** Statuses at or above it are TikTok Shop failing, not refusing what was sent. */
const SERVER_FAILURE_STATUS = 500;

/** A refusal of SellBridge's own access to TikTok Shop: the team fixes it, not the reseller. */
const OUR_ACCESS_PROBLEM =
  "Problema do nosso lado com o TikTok Shop, já estamos vendo. Depois é só clicar em Tentar de novo.";

const ACCESS_MESSAGES: Readonly<Record<number, string>> = {
  105005: OUR_ACCESS_PROBLEM,
  36009033: OUR_ACCESS_PROBLEM,
  36004004: "A autorização do TikTok Shop expirou antes de terminar. Conecte a loja de novo.",
};

const SHIPPING_MESSAGES: Readonly<Record<number, string>> = {
  21023035: "Organize o envio do pedido no TikTok Shop antes de baixar a etiqueta.",
  21042104: "Organize o envio do pedido no TikTok Shop antes de baixar a etiqueta.",
  11034037: "O TikTok Shop ainda está gerando a etiqueta. Tente de novo em alguns minutos.",
  11034023: "O TikTok Shop demorou para gerar a etiqueta. Tente de novo em alguns minutos.",
  21042102: "A etiqueta não pode mais ser impressa: o pacote já foi coletado.",
  21023059: "O pacote deste pedido foi cancelado no TikTok Shop.",
  21008043:
    "Este pedido é enviado pelo próprio TikTok (Fulfilled by TikTok): não há etiqueta para imprimir.",
  11034002:
    "Este pedido não usa o envio do TikTok Shop: a etiqueta é emitida fora dele e enviada pelo Seller Center.",
  21008017:
    "Este pedido não usa o envio do TikTok Shop: a etiqueta é emitida fora dele e enviada pelo Seller Center.",
};

const KNOWN_MESSAGES: Readonly<Record<number, string>> = {
  ...PRODUCT_MESSAGES,
  ...ACCESS_MESSAGES,
  ...SHIPPING_MESSAGES,
};

/** Refusals of the supplier's product data and of the title, by code. */
const FIXERS: ReadonlyMap<number, RefusalFixer> = new Map<number, RefusalFixer>([
  [12019011, "supplier"],
  [12052006, "supplier"],
  [12052181, "supplier"],
  [12052028, "supplier"],
  [12038005, "supplier"],
  [12038004, "supplier"],
  [12038014, "supplier"],
  [12019116, "supplier"],
  [12052051, "title"],
  [12052931, "title"],
  [12019064, "title"],
]);

/** Who has to act on a TikTok Shop refusal; null when it is no one's data to correct. */
export function tikTokShopFixedBy(code: number): RefusalFixer | null {
  return FIXERS.get(code) ?? null;
}

/** The refusal of a TikTok Shop `code` in Portuguese; the code itself only goes to the log. */
export function explainTikTokShopError(code: number, httpStatus: number): string {
  const known = Object.hasOwn(KNOWN_MESSAGES, code) ? KNOWN_MESSAGES[code] : undefined;
  if (known !== undefined) {
    return known;
  }
  if (code === 0 || httpStatus >= SERVER_FAILURE_STATUS) {
    return "O TikTok Shop não respondeu. Tente de novo daqui a pouco.";
  }
  return "O TikTok Shop não aceitou. Tente de novo daqui a pouco.";
}
