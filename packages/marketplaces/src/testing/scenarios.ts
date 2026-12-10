import { marketplaceAuthError, marketplaceError } from "../errors.ts";
import type {
  EndedListing,
  EndListingRequest,
  PublishProductInput,
  StockPriceUpdate,
  StoreCredentials,
} from "../types.ts";

/**
 * Deterministic rules of the simulated marketplace, so tests can trigger each path:
 * - title containing "[falha]"    → permanent rejection (not retried)
 * - title containing "[instavel]" → temporary failure (retried until attempts run out)
 * - title containing "[sem descricao]" → published, but the description is refused
 * - title containing "[exige atributos]" → refused without BRAND, MODEL and GTIN, like a
 *   Mercado Livre category that requires them (item 18)
 * - resent description containing "[descricao recusada]" → the resend is refused
 * - title containing "[exclusao recusada]" → deleting the listing is refused, like an item in
 *   promotion on Shopee
 * - title containing "[ja apagado]" → the listing was already deleted on the store
 * - price below R$ 5,00           → permanent rejection
 * - refresh token "mock-refresh-revoked" → store must be reconnected
 */
const MIN_PRICE_CENTS = 500;
export const MOCK_REVOKED_REFRESH_TOKEN = "mock-refresh-revoked";

export function assertCredentials(credentials: StoreCredentials): void {
  if (!credentials.accessToken.startsWith("mock-access-")) {
    throw marketplaceAuthError();
  }
}

export function assertRefreshable(refreshToken: string): void {
  if (refreshToken === MOCK_REVOKED_REFRESH_TOKEN || !refreshToken.startsWith("mock-refresh-")) {
    throw marketplaceAuthError();
  }
}

export const MOCK_DESCRIPTION_REFUSED =
  "A descrição não chegou à loja simulada. Reenvie a descrição.";

/** The description error of a publication, as the real marketplaces report it; null if none. */
export function descriptionErrorFor(input: PublishProductInput): string | null {
  return input.title.toLowerCase().includes("[sem descricao]") ? MOCK_DESCRIPTION_REFUSED : null;
}

export function assertDescriptionAccepted(plainText: string): void {
  if (plainText.toLowerCase().includes("[descricao recusada]")) {
    throw marketplaceError("A descrição foi recusada pela loja simulada", {
      retryable: false,
      status: 422,
    });
  }
}

const DEMANDED_ATTRIBUTES = ["BRAND", "MODEL", "GTIN"] as const;

function assertDemandedAttributes(input: PublishProductInput): void {
  if (!input.title.toLowerCase().includes("[exige atributos]")) {
    return;
  }
  const missing = DEMANDED_ATTRIBUTES.filter(
    (id) => (input.mercadoLivreAttributes?.[id] ?? "").trim() === "",
  );
  if (missing.length > 0) {
    throw marketplaceError(`Faltam atributos obrigatórios: ${missing.join(", ")}`, {
      retryable: false,
      status: 400,
    });
  }
}

export function assertPublishable(input: PublishProductInput): void {
  assertDemandedAttributes(input);
  const title = input.title.toLowerCase();
  if (title.includes("[falha]")) {
    throw marketplaceError("Anúncio recusado: o título contém termos não permitidos", {
      retryable: false,
      status: 422,
      fixedBy: "title",
    });
  }
  if (title.includes("[sem-marca]")) {
    throw marketplaceError("Falta no cadastro do fornecedor: Marca.", {
      retryable: false,
      status: 422,
      fixedBy: "supplier",
    });
  }
  if (title.includes("[instavel]")) {
    throw marketplaceError("Marketplace indisponível no momento", {
      retryable: true,
      status: 503,
    });
  }
  if (input.priceCents < MIN_PRICE_CENTS) {
    throw marketplaceError("Anúncio recusado: o preço mínimo é R$ 5,00", {
      retryable: false,
      status: 422,
    });
  }
}

export function assertPriceAccepted(update: StockPriceUpdate): void {
  if (update.priceCents !== undefined && update.priceCents < MIN_PRICE_CENTS) {
    throw marketplaceError("Preço abaixo do mínimo do marketplace", {
      retryable: false,
      status: 422,
    });
  }
}

export const MOCK_END_LISTING_REFUSED =
  "A loja simulada não deixa apagar um anúncio em promoção. Tire o anúncio da promoção e tente de novo.";

/** How the simulated store answers a deletion, by the scenario in the listing's title. */
export function endListingOutcome(request: EndListingRequest): EndedListing {
  const title = request.title.toLowerCase();
  if (title.includes("[exclusao recusada]")) {
    throw marketplaceError(MOCK_END_LISTING_REFUSED, { retryable: false, status: 422 });
  }
  if (title.includes("[ja apagado]")) {
    return "already_gone";
  }
  return "deleted";
}
