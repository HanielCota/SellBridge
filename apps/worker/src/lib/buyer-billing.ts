import {
  readMercadoLivreBuyerBilling,
  readShopeeBuyerBilling,
  type BuyerBilling,
  type MercadoLivreConfig,
  type ShopeeConfig,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { resolveStoreCredentials } from "./store-access.ts";

type MarketplaceBuyerBillingReader = (
  store: StoreCredentials,
  externalOrderId: string,
) => Promise<BuyerBilling | null>;

interface BuyerBillingWork {
  readonly externalOrderId: string;
  readonly store: {
    readonly marketplace: string;
    readonly externalShopId: string;
    readonly accessTokenEnc: string | null;
  };
}

interface SupplierBuyerBillingInput {
  readonly cipher: TokenCipher;
  readonly mercadoLivreConfig: MercadoLivreConfig;
  readonly shopeeConfig: ShopeeConfig;
}

/**
 * The buyer's CPF or CNPJ for the supplier's notes, read from the order's own marketplace.
 * Null when that marketplace sends no document or the store lost its access token.
 */
export function createSupplierBuyerBillingReader(
  input: SupplierBuyerBillingInput,
): (work: BuyerBillingWork) => Promise<BuyerBilling | null> {
  const readers: Readonly<Partial<Record<string, MarketplaceBuyerBillingReader>>> = {
    mercado_livre: async (store, orderId) =>
      readMercadoLivreBuyerBilling(input.mercadoLivreConfig, store, orderId),
    shopee: async (store, orderId) => readShopeeBuyerBilling(input.shopeeConfig, store, orderId),
  };
  return async (work) => {
    const read = readers[work.store.marketplace];
    if (read === undefined) {
      return null;
    }
    const store = resolveStoreCredentials(input.cipher, work.store);
    if (store === null) {
      return null;
    }
    return read(store, work.externalOrderId);
  };
}
