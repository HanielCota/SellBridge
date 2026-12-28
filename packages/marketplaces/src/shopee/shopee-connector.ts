import { defaultSleep } from "@sellbridge/shared/sleep";
import type {
  MarketplaceListingRemoval,
  MarketplaceConnector,
  StoreCredentials,
} from "../types.ts";
import type { StoreSetupProfile } from "@sellbridge/shared/developer-api";
import { updateShopProfile } from "./shop-profile.ts";
import {
  addShopeeDiscountItems,
  createShopeeDiscount,
  planShopeeDiscountItems,
  type ShopeeDiscountItem,
} from "./discounts.ts";
import {
  makePickupAndReturnAddress,
  readShopAddresses,
  type ShopeeShopAddress,
} from "./shop-addresses.ts";
import { type AttributeQuestionsInput, readAttributeQuestions } from "./attribute-questions.ts";
import { searchCategories } from "./catalog.ts";
import { isShopeeConfigured, type ShopeeConfig, type ShopeeContext } from "./client.ts";
import { publishProduct, updateDescription, updateStockPrice } from "./listings.ts";
import { publishShopeeModels } from "./variations.ts";
import { endShopeeListing } from "./end-listing.ts";
import {
  readItemStanding,
  type ShopeeItemReference,
  type ShopeeItemStanding,
} from "./item-standing.ts";
import {
  readShopeeBuyerBilling as readBuyerBilling,
  readShopeeSaleInvoice as readSaleInvoice,
  readShopeeSalePayments as readSalePayments,
  uploadShopeeSaleInvoice as uploadSaleInvoice,
} from "./invoice.ts";
import { authorizationUrl, exchangeCode, refreshTokens } from "./oauth.ts";
import { fetchOrder, listOrders, readShippingAddress } from "./orders.ts";
import {
  getShopeeShippingLabel as readShippingLabel,
  type ShopeeLabelAsk,
  readParcelStage,
  readShopeePickupOptions as readPickupOptions,
  readShopeeTrackingNumber as readTrackingNumber,
} from "./shipping.ts";
import { parseStoredOrderEvent, verifyWebhook } from "./webhook.ts";
import { getShopeeShippingLabels as readShippingLabels } from "./label-batch.ts";

export type { ShopeeConfig } from "./client.ts";
export type { ShopeeAttributeQuestion } from "./attributes.ts";

function createContext(config: ShopeeConfig): ShopeeContext {
  return {
    config,
    fetchImplementation: config.fetchImplementation ?? fetch,
    now: config.now ?? (() => new Date()),
    sleep: config.sleep ?? defaultSleep,
  };
}

export async function updateShopeeShopProfile(
  config: ShopeeConfig,
  store: StoreCredentials,
  profile: StoreSetupProfile,
) {
  return updateShopProfile(createContext(config), store, profile);
}

/** How an item stands on Shopee, read without changing it (see `readItemStanding`). */
export async function readShopeeItemStanding(
  config: ShopeeConfig,
  store: StoreCredentials,
  reference: ShopeeItemReference,
): Promise<ShopeeItemStanding> {
  return readItemStanding(createContext(config), store, reference);
}

/** The shop discount of a Loja Pronta setup: plan the prices, create it, add the items. */
export function shopeeShopDiscounts(config: ShopeeConfig) {
  const context = createContext(config);
  return {
    planItems: async (store: StoreCredentials, itemIds: readonly number[], percent: number) =>
      planShopeeDiscountItems(context, store, itemIds, percent),
    create: async (
      store: StoreCredentials,
      input: { name: string; startTime: number; endTime: number },
    ) => createShopeeDiscount(context, store, input),
    addItems: async (
      store: StoreCredentials,
      discountId: string,
      items: readonly ShopeeDiscountItem[],
    ) => addShopeeDiscountItems(context, store, discountId, items),
  };
}

export function createShopeeConnector(
  config: ShopeeConfig,
): MarketplaceConnector & MarketplaceListingRemoval {
  const context = createContext(config);
  return {
    id: "shopee",
    displayName: "Shopee",
    isConfigured: () => isShopeeConfigured(config),
    getAuthorizationUrl: (request) => authorizationUrl(config, request),
    exchangeCode: async (exchange) => exchangeCode(context, exchange),
    refreshTokens: async (refreshToken, store) =>
      refreshTokens(context, refreshToken, store.externalShopId),
    publishProduct: async (store, input, options) => publishProduct(context, store, input, options),
    publishShopeeModels: (store, input, models, options) =>
      publishShopeeModels(context, store, { input, models, options }),
    updateStockPrice: async (store, update) => updateStockPrice(context, store, update),
    updateDescription: async (store, update) => updateDescription(context, store, update),
    endListing: async (store, request) => endShopeeListing(context, store, request),
    listOrders: async (store, since) => listOrders(context, store, since),
    listUpdatedOrders: async (store, since) => listOrders(context, store, since, "update_time"),
    fetchOrder: async (store, resource) => fetchOrder(context, store, resource),
    orderResource: (orderId) => orderId,
    verifyWebhook: async (request) => verifyWebhook(config, request),
    parseStoredOrderEvent,
    readShippingAddress: async (store, orderId) => readShippingAddress(context, store, orderId),
  };
}

/**
 * The order's label. When the carrier picks it up, the pickup must be one the person confirmed
 * from {@link readShopeePickupOptions}: it is never scheduled on the shop's default address alone.
 *
 * @throws {AppError} EXTERNAL_PROVIDER with the PICKUP_CONFIRMATION_CAUSE cause when the pickup
 * needs confirming, and when Shopee no longer offers the confirmed address or time slot.
 */
export function getShopeeShippingLabel(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
  ask: ShopeeLabelAsk = {},
) {
  return readShippingLabel(createContext(config), store, orderId, ask);
}

/**
 * The labels of several orders of one shop, one PDF per carrier; an order that cannot print yet
 * comes back refused with its reason (pickups to confirm included).
 */
export function getShopeeShippingLabels(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderIds: readonly string[],
  ask: { renewDocument?: boolean | undefined } = {},
) {
  return readShippingLabels(createContext(config), store, orderIds, ask);
}

/** Where the sale's parcel is, so a sale already sent by other means is not sent again. */
export function readShopeeParcelStage(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readParcelStage(createContext(config), store, orderId);
}

/** Where the carrier can pick the order up, or "not needed" for a drop-off or an arranged one. */
export function readShopeePickupOptions(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readPickupOptions(createContext(config), store, orderId);
}

/** The tracking number Shopee gave the order, or null while it has none (no label emitted). */
export function readShopeeTrackingNumber(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readTrackingNumber(createContext(config), store, orderId);
}

/**
 * The mandatory Shopee attributes the publication leaves unanswered, for the reseller to answer.
 * Uploads the cover photo and asks Shopee for the category, as publishing does.
 */
export function readShopeeAttributeQuestions(
  config: ShopeeConfig,
  store: StoreCredentials,
  input: AttributeQuestionsInput,
) {
  return readAttributeQuestions(createContext(config), store, input);
}

/** The leaf Shopee categories matching what the reseller typed, for her to pick one. */
export function searchShopeeCategories(
  config: ShopeeConfig,
  store: StoreCredentials,
  text: string,
) {
  return searchCategories(createContext(config), store, text);
}

/** The reseller's sale note attached to the order, or null while there is none. */
export function readShopeeSaleInvoice(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readSaleInvoice(createContext(config), store, orderId);
}

/** The buyer's CPF or CNPJ and name for the note; null when Shopee sends no document. */
export function readShopeeBuyerBilling(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readBuyerBilling(createContext(config), store, orderId);
}

/** The order's payments for the note, with the card's brand and authorization code. */
export function readShopeeSalePayments(
  config: ShopeeConfig,
  store: StoreCredentials,
  orderId: string,
) {
  return readSalePayments(createContext(config), store, orderId);
}

/**
 * Attaches the reseller's authorized sale note (its XML) to the order. Call it at least
 * SHOPEE_INVOICE_DELAY_IN_MS after the note was authorized: Shopee does not know it before.
 *
 * @returns "sent", "already_attached" when the order already has this note, or "not_taken" when
 * the order takes no note (a carrier like Correios).
 * @throws {AppError} EXTERNAL_PROVIDER, not retryable, with the reason in the reseller's words when
 * the note does not fit Shopee's rules (model 55, accepted CFOPs, up to 1 MB) or Shopee refuses
 * it; retryable when Shopee is busy or does not know the note yet.
 */
export function uploadShopeeSaleInvoice(
  config: ShopeeConfig,
  store: StoreCredentials,
  input: { orderId: string; accessKey: string; xml: string },
) {
  return uploadSaleInvoice(createContext(config), store, input);
}

/** The shop's addresses and which serve pickup and return; no Shopee call creates one. */
export function readShopeeShopAddresses(config: ShopeeConfig, store: StoreCredentials) {
  return readShopAddresses(createContext(config), store);
}

/**
 * Makes one of the shop's addresses the carrier's pickup and return address, keeping its other
 * roles, and confirms it by reading the list again.
 *
 * @throws {AppError} EXTERNAL_PROVIDER, not retryable, when the shop no longer has the address or
 * Shopee refuses it; retryable when Shopee does not confirm the change.
 */
export function setShopeePickupAndReturnAddress(
  config: ShopeeConfig,
  store: StoreCredentials,
  selected: ShopeeShopAddress,
) {
  return makePickupAndReturnAddress(createContext(config), store, selected);
}
