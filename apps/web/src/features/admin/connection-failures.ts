import type { LiveMarketplace, MarketplaceFailureGroup } from "@sellbridge/database/repositories";
import { explainShopeeError } from "@sellbridge/marketplaces";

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

/**
 * A failure in Portuguese for the team. A problem already carries the reason the seller read;
 * a refusal logged with the marketplace's own words gets the same explanation the seller gets.
 */
export function failureText(marketplace: LiveMarketplace, group: MarketplaceFailureGroup): string {
  if (group.code === null) {
    return group.message;
  }
  if (marketplace === "shopee") {
    // The HTTP status is not logged with the refusal; it only shows when the error has no name.
    return explainShopeeError(group.code, group.message, 0);
  }
  return mercadoLivreRefusal(group.code, group.message);
}
