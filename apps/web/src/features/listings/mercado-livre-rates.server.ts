import {
  findFeeQuotes,
  findMercadoLivreFeeAccess,
  findProductFeeProfile,
  saveFeeQuotes,
} from "@sellbridge/database/repositories";
import {
  createMercadoLivreRatesReader,
  type MercadoLivreRatesReader,
} from "@sellbridge/marketplaces";
import { feeScheduleFrom } from "@sellbridge/shared/fee-schedule";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { mercadoLivreApiConfig, tokenCipher } from "@/lib/server/marketplaces";

export type { MercadoLivreRatesReading } from "@sellbridge/marketplaces";

/** The product's commission and shipping as the reseller's Mercado Livre stores charge them. */
export const readMercadoLivreRates: MercadoLivreRatesReader = createMercadoLivreRatesReader({
  config: mercadoLivreApiConfig,
  schedule: feeScheduleFrom(environment),
  decrypt: (value) => tokenCipher.decrypt(value),
  findStores: async (tenantId, storeIds, now) =>
    findMercadoLivreFeeAccess(database, tenantId, storeIds, now),
  findProfile: async (productId) => findProductFeeProfile(database, productId),
  findQuotes: async (storeId, quoteKeys) => findFeeQuotes(database, storeId, quoteKeys),
  saveQuotes: async (storeId, quotes) => saveFeeQuotes(database, storeId, quotes),
});
