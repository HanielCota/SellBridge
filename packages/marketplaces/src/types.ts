import type { ListingSaleTerms } from "@sellbridge/shared/product-sale-terms";
import type { ProductFiscal } from "@sellbridge/shared/product-fiscal";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import type { Cents } from "@sellbridge/shared/money";
import type { MarketplaceShippingAddress, ShippingAddressReading } from "./shipping-address.ts";

export type MarketplaceId = "mock" | "mercado_livre" | "shopee" | "tiktok_shop";

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Absolute expiration; null when the marketplace does not expire tokens. */
  expiresAt: Date | null;
}

export interface ConnectedShop {
  externalShopId: string;
  shopName: string;
}

export interface AuthorizationRequest {
  state: string;
  redirectUri: string;
  /** PKCE verifier, when the marketplace requires it. */
  codeVerifier?: string | undefined;
}

export interface CodeExchange {
  code: string;
  redirectUri: string;
  codeVerifier?: string | undefined;
  /** The shop the marketplace sent back with the code (Shopee's `shop_id`), when it does. */
  externalShopId?: string | undefined;
}

export interface PublishProductInput {
  idempotencyKey: string;
  title: string;
  description: string;
  priceCents: Cents;
  stock: number;
  sku: string;
  imageUrls: readonly string[];
  /** Category attribute ids (BRAND, MODEL, GTIN...) and their actual values. */
  mercadoLivreAttributes?: Readonly<Record<string, string>>;
  /** The reseller's answers to mandatory Shopee attributes the sheet leaves unanswered. */
  shopeeAttributeAnswers?: readonly ShopeeAttributeAnswer[];
  /** The Shopee category the reseller picked; Shopee suggests one from the title when absent. */
  shopeeCategoryId?: number | null;
  /** The Mercado Livre category the supplier chose (MLB…); predicted from the title when null. */
  mercadoLivreCategoryId?: string | null;
  /** Warranty and made-to-order time; Mercado Livre sends them as `sale_terms`. */
  saleTerms?: ListingSaleTerms;
  /** A YouTube video id (not the link). */
  videoId?: string | null;
  /** Packed weight in grams (the product's fiscal net weight); TikTok Shop requires it. */
  packageWeightGrams?: number | null;
  /** Product data shared by sellers; the seller's own tax rates are configured in the channel. */
  productFiscal?: Pick<ProductFiscal, "ncm" | "origin" | "unit" | "cest">;
  /**
   * The grid this item is one colour and size of: every combination goes out under this name so
   * Mercado Livre groups them on one page (User Products family_name). Null for a plain product.
   */
  familyName?: string | null;
  /**
   * The family may be dropped where the marketplace cannot group items (a Mercado Livre account
   * without User Products): the item then goes out alone under its own title.
   */
  familyOptional?: boolean;
}

export type SizeChartCreationReservation =
  { state: "reserved" | "uncertain" } | { state: "created"; chartId: string };

/** Durable across publication jobs and worker restarts. */
export interface SizeChartCreationJournal {
  reserve: (key: string) => Promise<SizeChartCreationReservation>;
  complete: (key: string, chartId: string) => Promise<void>;
  release: (key: string) => Promise<void>;
}

export interface PublishOptions {
  sizeChartCreation?: SizeChartCreationJournal;
  /** When an earlier attempt began creating the item (it may have landed); null if none did. */
  creationStartedAt: Date | null;
  beforeCreate: () => Promise<void>;
  /** Only called when the API definitively refused creation. */
  creationRejected: () => Promise<void>;
  /** Reconciliation, past the settle window, found no item: the earlier creation never landed. */
  creationAbsent: () => Promise<void>;
}

export interface PublishedListing {
  externalId: string;
  externalUrl: string | null;
  /** Recovered an earlier creation, so the worker still needs to confirm stock and price. */
  recovered?: true;
  /**
   * Why the marketplace did not take the description, in the reseller's words; null when it
   * did. The listing is live either way: a missing description never fails a publication.
   */
  descriptionError?: string | null;
}

export interface ShopeeListingModel {
  targetId: string;
  color: string | null;
  size: string | null;
  gtin?: string | null;
  priceCents: Cents;
  stock: number;
  /** The photo of the model's colour, shown on the colour's option button. */
  colorImageUrl?: string | null;
}

export interface PublishedShopeeModel extends PublishedListing {
  targetId: string;
}

export interface ShopeeModelPublishOptions extends PublishOptions {
  knownItemId?: string;
  variationsStarted: boolean;
  beforeInitVariations: () => Promise<void>;
  variationsRejected: () => Promise<void>;
  recordModels: (models: readonly PublishedShopeeModel[]) => Promise<void>;
}

export interface DescriptionUpdate {
  externalId: string;
  plainText: string;
}

/** A listing the reseller deleted, to be ended for good on the marketplace. */
export interface EndListingRequest {
  externalId: string;
  /** For logs and the simulated store's scenarios; never sent to a marketplace. */
  title: string;
}

/**
 * How an end-listing call finished: `deleted` when this call removed the item, `already_gone`
 * when the marketplace no longer had it (deleted there by hand, for example).
 */
export type EndedListing = "deleted" | "already_gone";

export interface StockPriceUpdate {
  externalId: string;
  priceCents?: Cents | undefined;
  stock?: number | undefined;
}

export interface MarketplaceOrderItem {
  externalListingId: string;
  title: string;
  quantity: number;
  unitPriceCents: Cents;
}

export interface MarketplaceOrder {
  externalOrderId: string;
  status: "pending" | "paid" | "shipped" | "delivered" | "cancelled" | "returned";
  totalCents: Cents;
  /**
   * True when the marketplace did not confirm what the buyer paid this time (Shopee's escrow went
   * unread) and the total is the item prices' sum: a total already stored is kept.
   */
  totalIsEstimate?: boolean | undefined;
  /** Omitted when the marketplace has yet to report its fee. */
  marketplaceFeeCents?: Cents | undefined;
  /**
   * The part of `marketplaceFeeCents` that pays affiliates (Shopee): the seller's own choice, not
   * what the marketplace charges on every sale. Undefined when there is none.
   */
  affiliateFeeCents?: Cents | undefined;
  /**
   * Money already given back to the buyer across the order's payments (latest total); undefined
   * when the source did not report payments this time.
   */
  refundedCents?: Cents | undefined;
  /**
   * What the seller pays the marketplace to ship this sale (Mercado Envios); undefined when the
   * marketplace did not report it this time, so the last known value stays.
   */
  sellerShippingCents?: Cents | undefined;
  buyerName: string | null;
  /**
   * The marketplace cart the order was bought in: every order of a cart ships in one package
   * with one label. Null when bought alone; undefined when the marketplace has no carts.
   */
  packId?: string | null | undefined;
  /**
   * Where the parcel goes, when the marketplace sends it with the order (validated with
   * `marketplaceShippingAddressSchema`); undefined when it does not. Stored encrypted.
   */
  shippingAddress?: MarketplaceShippingAddress | undefined;
  orderedAt: Date;
  items: MarketplaceOrderItem[];
}

/** A store's orders in a date range, oldest order first, read up to the connector's limit. */
export interface MarketplaceOrderBatch {
  orders: MarketplaceOrder[];
  /** Numbers of the orders left out of `orders` because the marketplace is reviewing a return. */
  returnsUnderReview?: readonly string[] | undefined;
  /** Numbers of the orders left out of `orders` because the buyer's request to cancel is open. */
  cancelRequests?: readonly string[] | undefined;
  /** Set when the read stopped at its limit with orders left: the next read starts here. */
  resumeFrom: Date | null;
}

export interface WebhookRequest {
  headers: Headers;
  rawBody: string;
}

export interface ParsedWebhookEvent {
  externalEventId: string;
  topic: string;
  /** Shop that the event belongs to, used to find the store connection. */
  externalShopId: string | null;
  /** Resource referenced by the event (order id, item id...), when present. */
  resource: string | null;
  payload: unknown;
}

export type WebhookVerification =
  { valid: true; event: ParsedWebhookEvent } | { valid: false; reason: string; payload: unknown };

/**
 * Order reference read back from a stored webhook payload: the shop that owns the
 * order and the resource to fetch, or "incomplete" when the payload lacks either.
 */
export type StoredOrderEvent =
  { kind: "order"; externalShopId: string; resource: string } | { kind: "incomplete" };

/** Credentials available to an operation on behalf of a connected store. */
export interface StoreCredentials {
  externalShopId: string;
  accessToken: string;
}

/**
 * Single contract every marketplace integration implements. The web app and the
 * worker only talk to marketplaces through this interface.
 */
export interface MarketplaceAuthorization {
  getAuthorizationUrl(request: AuthorizationRequest): string;
  exchangeCode(exchange: CodeExchange): Promise<{ tokens: OAuthTokens; shop: ConnectedShop }>;
  /** `store` names the shop the token belongs to; Shopee refreshes per shop. */
  refreshTokens(refreshToken: string, store: { externalShopId: string }): Promise<OAuthTokens>;
}

export interface MarketplacePublishing {
  publishProduct(
    credentials: StoreCredentials,
    input: PublishProductInput,
    options?: PublishOptions,
  ): Promise<PublishedListing>;
}

export interface ShopeeModelPublisher {
  publishShopeeModels(
    credentials: StoreCredentials,
    input: PublishProductInput,
    models: readonly ShopeeListingModel[],
    options: ShopeeModelPublishOptions,
  ): Promise<PublishedShopeeModel[]>;
}

export interface MarketplaceListingUpdates {
  updateStockPrice(credentials: StoreCredentials, update: StockPriceUpdate): Promise<void>;
  /** Replaces the description of a live listing (the resend of a description that failed). */
  updateDescription(credentials: StoreCredentials, update: DescriptionUpdate): Promise<void>;
}

export interface MarketplaceListingRemoval {
  /**
   * Deletes a listing on the marketplace for good; it cannot be reopened afterwards. A refusal
   * (promotion, vacation mode…) throws a marketplace error in the reseller's words.
   */
  endListing(credentials: StoreCredentials, request: EndListingRequest): Promise<EndedListing>;
}

export interface MarketplaceOrders {
  listOrders(credentials: StoreCredentials, since: Date): Promise<MarketplaceOrderBatch>;
  /** Lists orders changed since a date, including orders created earlier. */
  listUpdatedOrders?(credentials: StoreCredentials, since: Date): Promise<MarketplaceOrderBatch>;
  /** Loads one order referenced by a webhook `resource` (the payload itself is never trusted). */
  fetchOrder(credentials: StoreCredentials, resource: string): Promise<MarketplaceOrder>;
  /**
   * Optional: the `fetchOrder` resource of an order known only by its number, so the periodic
   * order check reads it the way a notification does. Absent means the check skips the marketplace.
   */
  orderResource?: (externalOrderId: string) => string;

  /**
   * Optional: reads an order's shipping address with its own call, for marketplaces that do not
   * send it with the order. Absent means "unavailable" (docs/marketplaces/order-shipping-address.md).
   */
  readShippingAddress?(
    credentials: StoreCredentials,
    externalOrderId: string,
  ): Promise<ShippingAddressReading>;
}

export interface MarketplaceWebhooks {
  verifyWebhook(request: WebhookRequest): Promise<WebhookVerification>;
  /** Reads the order reference of a stored webhook event; null when the topic is not about orders. */
  parseStoredOrderEvent(topic: string, rawPayload: unknown): StoredOrderEvent | null;
}

export interface MarketplaceConnector
  extends
    MarketplaceAuthorization,
    MarketplacePublishing,
    MarketplaceListingUpdates,
    MarketplaceOrders,
    MarketplaceWebhooks,
    Partial<MarketplaceListingRemoval>,
    Partial<ShopeeModelPublisher> {
  readonly id: MarketplaceId;
  readonly displayName: string;
  /** False when required credentials are missing; the UI shows "em breve". */
  isConfigured(): boolean;
}
