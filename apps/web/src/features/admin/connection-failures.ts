import type { LiveMarketplace, MarketplaceFailureGroup } from "@sellbridge/database/repositories";
import { explainShopeeError, isTemporaryShopeeRefusal } from "@sellbridge/marketplaces";

/** Longest marketplace text quoted on the card. */
const QUOTED_TEXT_LENGTH = 160;

function quoted(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, QUOTED_TEXT_LENGTH);
}

function mercadoLivreRefusal(code: string, message: string): string {
  const said = quoted(message);
  if (said === "") {
    return `O Mercado Livre recusou a operação (código ${code}).`;
  }
  return `O Mercado Livre recusou a operação e disse: "${said}" (código ${code}).`;
}

/** The seller's explanation, then Shopee's own words and error name, which only the team reads. */
function shopeeRefusal(code: string, message: string): string {
  // The HTTP status is not logged with the refusal, so it never picks the explanation here.
  const explained = explainShopeeError(code, message, 0, isTemporaryShopeeRefusal(code, message));
  const said = quoted(message);
  if (said === "") {
    return `${explained} Código da Shopee: ${code}.`;
  }
  return `${explained} A Shopee disse: "${said}" (código ${code}).`;
}

/**
 * A failure in Portuguese for the team. A problem already carries the reason the seller read;
 * a refusal logged with the marketplace's own words keeps those words and the code for support.
 */
export function failureText(marketplace: LiveMarketplace, group: MarketplaceFailureGroup): string {
  if (group.code === null) {
    return group.message;
  }
  if (marketplace === "shopee") {
    return shopeeRefusal(group.code, group.message);
  }
  return mercadoLivreRefusal(group.code, group.message);
}
