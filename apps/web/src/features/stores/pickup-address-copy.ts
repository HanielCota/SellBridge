import type { StorePickupAddressResult } from "@sellbridge/shared/store-pickup-address";
import type { AddressPart } from "@/features/fulfillment/shop-sender-address";
import type { StatusTone } from "@/components/data/tone-status";
import type { PickupSupplierAddress } from "@sellbridge/database/repositories";
import { supplierAddressLines } from "@/features/fulfillment/shopee-pickup";

/** A store's last pickup address check, as the stores page receives it. */
export interface PickupAddressNoticeInput {
  result: StorePickupAddressResult;
  appliedAt: Date | null;
  supplierName: string | null;
  supplierAddress: PickupSupplierAddress | null;
}

/** What a store's pickup address notice says; kept apart from the component to test it alone. */
export interface PickupAddressNoticeCopy {
  tone: Extract<StatusTone, "success" | "warning" | "muted">;
  /** The status pill, in the reseller's words. */
  label: string;
  paragraphs: readonly string[];
  /** The supplier's address in lines, with a button to copy it; empty when not needed. */
  addressLines: readonly string[];
  /** What to do on the marketplace, one step per line. */
  steps: readonly string[];
  /** The button that checks again; null when there is nothing left to do. */
  actionLabel: string | null;
  /** Where the fix is made on the marketplace, opened in a new tab; null when there is none. */
  link: { label: string; href: string } | null;
  /** The three numbered steps, each next to its own action; null for the plain layout. */
  guide: PickupAddressGuide | null;
}

/** Titles of the guided steps: copy the address, fix it on the marketplace, come back. */
export interface PickupAddressGuide {
  addressStep: string;
  linkStep: string;
  confirmStep: string;
}

/** For this long after SellBridge changed the address, the card says so. */
const APPLIED_NOTICE_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

const ADDED = "Já cadastrei";

/** The Seller Centre page that lists the shop addresses. */
const SHOPEE_ADDRESSES_LINK = {
  label: "Abrir endereços na Shopee",
  href: "https://seller.shopee.com.br/portal/settings/shop/address",
} as const;
const FIXED = "Já arrumei";

/** The marketplace with its article, as a sentence needs it ("a Shopee", "no Mercado Livre"). */
const MARKETPLACE_WORDS: Readonly<Record<string, { the: string; at: string }>> = {
  shopee: { the: "a Shopee", at: "na Shopee" },
  mercado_livre: { the: "o Mercado Livre", at: "no Mercado Livre" },
};
const ANY_MARKETPLACE = { the: "o marketplace", at: "no marketplace" };

function supplierOf(check: PickupAddressNoticeInput): string {
  return check.supplierName ?? "o fornecedor";
}

function linesOf(check: PickupAddressNoticeInput): string[] {
  return check.supplierAddress === null ? [] : supplierAddressLines(check.supplierAddress);
}

function appliedCopy(check: PickupAddressNoticeInput): PickupAddressNoticeCopy {
  return {
    tone: "success",
    label: "Coleta e devolução no fornecedor",
    paragraphs: [
      `Trocamos sozinhos: a Shopee agora coleta e devolve os pacotes desta loja no endereço de ${supplierOf(check)}.`,
      "Pedidos que já tinham coleta marcada continuam no endereço antigo. O seu endereço continua cadastrado na Shopee.",
    ],
    addressLines: [],
    steps: [],
    actionLabel: null,
    link: null,
    guide: null,
  };
}

function shopeeMissingCopy(check: PickupAddressNoticeInput): PickupAddressNoticeCopy {
  const supplier = supplierOf(check);
  return {
    tone: "warning",
    label: "Falta um passo na Shopee",
    paragraphs: [`Faça uma vez só e a Shopee passa a coletar em ${supplier}.`],
    addressLines: linesOf(check),
    steps: [],
    actionLabel: ADDED,
    link: SHOPEE_ADDRESSES_LINK,
    guide: {
      addressStep: "Copie o endereço",
      linkStep: "Cadastre na Shopee",
      confirmStep: "Volte e confirme",
    },
  };
}

function notMarkedCopy(check: PickupAddressNoticeInput): PickupAddressNoticeCopy {
  return {
    tone: "warning",
    label: "Marque o endereço do fornecedor",
    paragraphs: [
      `O endereço de ${supplierOf(check)} já está na sua loja da Shopee. Falta marcar como de coleta e devolução.`,
    ],
    addressLines: linesOf(check),
    steps: [],
    actionLabel: FIXED,
    link: SHOPEE_ADDRESSES_LINK,
    guide: {
      addressStep: "Ache este endereço",
      linkStep: "Marque como coleta e devolução",
      confirmStep: "Volte e confirme",
    },
  };
}

function mercadoLivreMissingCopy(check: PickupAddressNoticeInput): PickupAddressNoticeCopy {
  const supplier = supplierOf(check);
  return {
    tone: "warning",
    label: "Envios saindo de outro endereço",
    paragraphs: [
      `O Mercado Livre ainda espera os envios e as devoluções desta loja em outro endereço. Eles precisam ir para ${supplier}.`,
      "O Mercado Livre só deixa você mesmo trocar esse endereço.",
    ],
    addressLines: linesOf(check),
    steps: [
      "Copie o endereço acima.",
      "No Mercado Livre, abra Meus dados › Endereços e adicione este endereço (se ainda não estiver lá).",
      "Marque-o como endereço de envio e devolução. O seu endereço de compra continua o da sua casa.",
      `Volte aqui e toque em “${FIXED}”.`,
    ],
    actionLabel: FIXED,
    link: null,
    guide: null,
  };
}

function missingCopy(
  check: PickupAddressNoticeInput,
  marketplace: string,
): PickupAddressNoticeCopy {
  return marketplace === "shopee" ? shopeeMissingCopy(check) : mercadoLivreMissingCopy(check);
}

/**
 * Null when there is nothing to tell: the address is right and was not changed by SellBridge this
 * week, or the store was never checked.
 */
export function pickupAddressNoticeCopy(
  check: PickupAddressNoticeInput | null,
  marketplace: string,
  now: Date,
): PickupAddressNoticeCopy | null {
  if (check === null) {
    return null;
  }
  const words = MARKETPLACE_WORDS[marketplace] ?? ANY_MARKETPLACE;
  switch (check.result) {
    case "ready": {
      const recent =
        check.appliedAt !== null &&
        now.getTime() - check.appliedAt.getTime() < APPLIED_NOTICE_MILLISECONDS;
      return recent ? appliedCopy(check) : null;
    }
    case "missing":
      return missingCopy(check, marketplace);
    case "not_marked":
      return notMarkedCopy(check);
    case "several_suppliers":
      return {
        tone: "muted",
        label: "Coleta com mais de um fornecedor",
        paragraphs: [
          `Esta loja vende de mais de um fornecedor, e ${words.the} só coleta em um endereço. Por isso não trocamos o endereço de coleta sozinhos.`,
          "Fale com o suporte para combinar de onde saem os pacotes.",
        ],
        addressLines: [],
        steps: [],
        actionLabel: null,
        link: null,
        guide: null,
      };
    case "no_supplier_address":
      return {
        tone: "muted",
        label: "Fornecedor sem endereço",
        paragraphs: [
          `${check.supplierName ?? "O fornecedor"} ainda não cadastrou o endereço de onde envia. Quando cadastrar, a coleta desta loja passa para lá.`,
        ],
        addressLines: [],
        steps: [],
        actionLabel: "Conferir endereço de coleta",
        link: null,
        guide: null,
      };
    default:
      return {
        tone: "muted",
        label: "Endereço de coleta não conferido",
        paragraphs: [`Não conseguimos ler os endereços desta loja ${words.at} agora.`],
        addressLines: [],
        steps: [],
        actionLabel: "Conferir endereço de coleta",
        link: null,
        guide: null,
      };
  }
}

/** Each part as the reseller reads it in the Shopee address form. */
const PART_WORDS: Readonly<Record<AddressPart, string>> = {
  cep: "o CEP",
  street: "a rua",
  number: "o número",
  complement: "o complemento",
};

const partList = new Intl.ListFormat("pt-BR", { type: "conjunction" });

/** What is off in the shop address that is almost the supplier's; null when there is none. */
export function pickupDifferencesCopy(differences: readonly AddressPart[]): string | null {
  if (differences.length === 0) {
    return null;
  }
  const parts = partList.format(differences.map((part) => PART_WORDS[part]));
  return `Achamos o endereço na Shopee, mas falta acertar ${parts}. Deixe igual ao do passo 1 e toque de novo em ${ADDED}.`;
}

/** What the toast says after "Já cadastrei" or "Já arrumei". */
export function pickupRecheckOutcome(result: StorePickupAddressResult): {
  kind: "success" | "warning";
  title: string;
} {
  if (result === "ready") {
    return { kind: "success", title: "Pronto: coleta e devolução no endereço do fornecedor" };
  }
  if (result === "unavailable") {
    return { kind: "warning", title: "Não conseguimos conferir agora. Tente daqui a pouco." };
  }
  return { kind: "warning", title: "Ainda não está no endereço do fornecedor" };
}
