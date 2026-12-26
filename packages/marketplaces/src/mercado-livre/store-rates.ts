import { brazilDay } from "@sellbridge/shared/brazil-time";
import {
  costliestMercadoLivreRates,
  type FeeSchedule,
  type MercadoLivreStoreRates,
} from "@sellbridge/shared/fee-model";
import { AppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  mercadoLivreShippingBands,
  shippingBandsFromQuotes,
  shippingQuotePricesCents,
} from "@sellbridge/shared/mercado-livre-shipping";
import type { MercadoLivreConfig } from "./client.ts";
import { MERCADO_ENVIOS_OFF_MESSAGE } from "./error-messages.ts";
import { createRefusalMemory, type Quote, readQuotes, type RefusalMemory } from "./quote-cache.ts";
import {
  packageDimensionsOf,
  type PackageDimensions,
  readMercadoLivreCommission,
  readMercadoLivreItemCategory,
  readMercadoLivreShippingCost,
} from "./sale-costs.ts";

/**
 * The commission is asked at R$ 100,00: above the free shipping threshold no fixed fee mixes in,
 * and a category's percentage seldom changes with the price.
 */
const COMMISSION_QUOTE_PRICE_CENTS = 10_000;

/**
 * Turning Mercado Envios on is the seller's act on Mercado Livre: until then every shipping quote
 * of the store, whatever the product, would be refused (48 times a day for one store on 06/12/2026).
 */
const MERCADO_ENVIOS_OFF_REST_MILLISECONDS = 60 * 60 * 1000;

/** A connected Mercado Livre store whose account can be asked for its sale costs. */
interface FeeAccess {
  storeConnectionId: string;
  externalShopId: string;
  /** Still encrypted: decrypted right before the requests. */
  accessTokenEnc: string;
}

/** What Mercado Livre needs to quote a product's sale costs. */
interface FeeProfile {
  categoryId: string | null;
  attributes: Record<string, string>;
  weightGrams: number | null;
}

/** What the reader needs from the app running it: the site and the worker each bring their own. */
export interface MercadoLivreRatesDependencies {
  config: MercadoLivreConfig;
  schedule: FeeSchedule;
  decrypt: (value: string) => string;
  findStores: (tenantId: string, storeIds: readonly string[], now: Date) => Promise<FeeAccess[]>;
  findProfile: (productId: string) => Promise<FeeProfile | null>;
  findQuotes: (
    storeConnectionId: string,
    quoteKeys: readonly string[],
  ) => Promise<ReadonlyMap<string, Quote>>;
  saveQuotes: (
    storeConnectionId: string,
    quotes: readonly ({ quoteKey: string } & Quote)[],
  ) => Promise<void>;
  /** Waits for the store's turn before each request; absent asks at once. */
  waitTurn?: (storeConnectionId: string) => Promise<void>;
}

export interface MercadoLivreRatesRequest {
  productId: string;
  storeIds: readonly string[];
  /**
   * The published item on each store, by store id: its own category sets the commission instead
   * of the product's, which may be missing or another one.
   */
  itemIds?: Readonly<Record<string, string>>;
  /**
   * The month's first moment, for the monthly check: asks again whatever was read before it and
   * keeps the answers to compare next month. Absent, a day-old answer still serves.
   */
  readSince?: Date;
}

export type MercadoLivreRatesReader = (
  tenantId: string,
  request: MercadoLivreRatesRequest,
) => Promise<MercadoLivreRatesReading | null>;

/** One reader's dependencies with what it remembers of the refusals, per process. */
interface ReaderContext extends MercadoLivreRatesDependencies {
  /** A refusal rests a while instead of being asked on every view. */
  refusals: RefusalMemory;
  /** Stores whose account has no Mercado Envios, asked again after the rest. */
  storesWithoutMercadoEnvios: RefusalMemory;
}

/** A product's Mercado Livre costs on the reseller's stores, and where they came from. */
export interface MercadoLivreRatesReading {
  /** Of several stores, the costliest (fee-model.ts `costliestMercadoLivreRates`). */
  rates: MercadoLivreStoreRates;
  /** Every store's commission came from Mercado Livre, not from the configured estimate. */
  liveCommission: boolean;
  /** Every store's shipping came from Mercado Livre, not from the published table. */
  liveShipping: boolean;
  /** When the oldest answer used was read, in ISO 8601; null when none came from Mercado Livre. */
  readAt: string | null;
  /** One of the stores has no Mercado Envios: its shipping is estimated until the seller turns it on. */
  mercadoEnviosOff: boolean;
  /**
   * Mercado Livre left something unanswered that it could still answer: the numbers lean on an
   * older answer or an estimate. A store without Mercado Envios is not a missing answer.
   */
  incomplete: boolean;
  /**
   * What the stores charged at the check before this month's; a cost with no earlier answer
   * repeats today's. Only when `readSince` was given.
   */
  previousRates?: MercadoLivreStoreRates;
}

interface StoreReading {
  rates: MercadoLivreStoreRates;
  previousRates: MercadoLivreStoreRates;
  liveCommission: boolean;
  liveShipping: boolean;
  mercadoEnviosOff: boolean;
  incomplete: boolean;
  used: Quote[];
}

interface ProductQuotes {
  profile: FeeProfile;
  schedule: FeeSchedule;
  dimensions: PackageDimensions | null;
  readSince: Date | undefined;
  itemIds: Readonly<Record<string, string>>;
}

function estimateFor({ profile, schedule }: ProductQuotes): MercadoLivreStoreRates {
  const category = profile.categoryId;
  return {
    commissionBasisPoints:
      (category === null ? undefined : schedule.categoryFeeBasisPoints[category]) ??
      schedule.marketplaceFeeBasisPoints,
    shippingBands: mercadoLivreShippingBands(profile.weightGrams ?? schedule.defaultWeightGrams),
  };
}

function dimensionsKey(dimensions: PackageDimensions): string {
  const { heightCentimeters, widthCentimeters, lengthCentimeters, weightGrams } = dimensions;
  return `${heightCentimeters}x${widthCentimeters}x${lengthCentimeters},${weightGrams}`;
}

/** What to ask the store for this product, by quote key. */
function askersFor(
  context: ReaderContext,
  access: FeeAccess,
  product: ProductQuotes,
): Map<string, () => Promise<number>> {
  const store = {
    externalShopId: access.externalShopId,
    accessToken: context.decrypt(access.accessTokenEnc),
  };
  const askers = new Map<string, () => Promise<number>>();
  const { categoryId } = product.profile;
  if (categoryId !== null) {
    askers.set(`commission:${categoryId}`, () =>
      readMercadoLivreCommission(context.config, store, {
        categoryId,
        priceCents: COMMISSION_QUOTE_PRICE_CENTS,
      }),
    );
  }
  const { dimensions } = product;
  if (dimensions === null) {
    return askers;
  }
  for (const priceCents of shippingQuotePricesCents()) {
    askers.set(`shipping:${dimensionsKey(dimensions)}:${priceCents}`, () =>
      readMercadoLivreShippingCost(context.config, store, { dimensions, priceCents }),
    );
  }
  return askers;
}

function loggedAsk(
  context: ReaderContext,
  storeConnectionId: string,
  askers: ReadonlyMap<string, () => Promise<number>>,
): (quoteKey: string) => Promise<number> {
  return async (quoteKey) => {
    const ask = askers.get(quoteKey);
    if (ask === undefined) {
      throw new Error(`No Mercado Livre request for quote ${quoteKey}`);
    }
    await context.waitTurn?.(storeConnectionId);
    try {
      return await ask();
    } catch (error) {
      context.refusals.remember(`${storeConnectionId}:${quoteKey}`, new Date());
      if (error instanceof AppError && error.message === MERCADO_ENVIOS_OFF_MESSAGE) {
        context.storesWithoutMercadoEnvios.remember(storeConnectionId, new Date());
      }
      // The quote key holds what was asked (category, or package and price), never personal data.
      logger.warn("mercado_livre.fee_quote_failed", {
        storeConnectionId,
        quote: quoteKey.split(":")[0],
        asked: quoteKey,
        status: error instanceof AppError ? (error.details.status ?? null) : null,
        reason: error instanceof Error ? error.message : "unknown",
      });
      throw error;
    }
  };
}

interface StoreQuoteKeys {
  commission: string | null;
  shipping: string[];
}

function storeReadingFrom(
  quotes: ReadonlyMap<string, Quote>,
  keys: StoreQuoteKeys,
  estimate: MercadoLivreStoreRates,
  gaps: { mercadoEnviosOff: boolean; incomplete: boolean },
): StoreReading {
  const commission = keys.commission === null ? undefined : quotes.get(keys.commission);
  const shipping = keys.shipping.flatMap((key) => {
    const quote = quotes.get(key);
    return quote === undefined ? [] : [quote];
  });
  const liveShipping = keys.shipping.length > 0 && shipping.length === keys.shipping.length;
  const rates: MercadoLivreStoreRates = {
    commissionBasisPoints: commission?.amount ?? estimate.commissionBasisPoints,
    shippingBands: liveShipping
      ? shippingBandsFromQuotes(shipping.map((quote) => quote.amount))
      : estimate.shippingBands,
  };
  return {
    rates,
    previousRates: rates,
    liveCommission: commission !== undefined,
    liveShipping,
    ...gaps,
    used: [...(commission === undefined ? [] : [commission]), ...(liveShipping ? shipping : [])],
  };
}

/**
 * The product in the category of its item on the store. Unread, it has none: the product's own may
 * be another one, and its commission would pass for the item's.
 */
async function inItemCategory(
  context: ReaderContext,
  access: FeeAccess,
  product: ProductQuotes,
): Promise<ProductQuotes> {
  const { storeConnectionId, externalShopId, accessTokenEnc } = access;
  const itemId = product.itemIds[storeConnectionId];
  if (itemId === undefined) {
    return product;
  }
  const store = { externalShopId, accessToken: context.decrypt(accessTokenEnc) };
  await context.waitTurn?.(storeConnectionId);
  try {
    const categoryId = await readMercadoLivreItemCategory(context.config, store, itemId);
    return { ...product, profile: { ...product.profile, categoryId } };
  } catch (error) {
    logger.warn("mercado_livre.item_category_unread", {
      storeConnectionId,
      itemId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return { ...product, profile: { ...product.profile, categoryId: null } };
  }
}

const MONTH_SLOTS = ["month-even", "month-odd"] as const;

/** Two slots taking turns: this month's answers never overwrite the ones they compare with. */
function monthSlotOf(monthStart: Date): (typeof MONTH_SLOTS)[number] {
  const month = Number.parseInt(brazilDay(monthStart).slice(5, 7), 10);
  return month % 2 === 0 ? "month-even" : "month-odd";
}

/**
 * Keeps the month's answers apart from the ones the price screens refresh, and gives what each
 * cost was before the month: the last check's answer, else the last one any screen had read.
 */
async function quotesBeforeMonth(
  context: ReaderContext,
  storeConnectionId: string,
  monthStart: Date,
  answers: { now: ReadonlyMap<string, Quote>; saved: ReadonlyMap<string, Quote> },
): Promise<ReadonlyMap<string, Quote>> {
  const quoteKeys = [...answers.now.keys()];
  const kept = await context.findQuotes(
    storeConnectionId,
    quoteKeys.flatMap((key) => MONTH_SLOTS.map((slot) => `${slot}:${key}`)),
  );
  const isEarlier = (quote: Quote | undefined): quote is Quote =>
    quote !== undefined && quote.readAt < monthStart;
  const before = new Map(answers.now);
  for (const key of quoteKeys) {
    const [lastCheck] = MONTH_SLOTS.map((slot) => kept.get(`${slot}:${key}`))
      .filter(isEarlier)
      .toSorted((first, second) => second.readAt.getTime() - first.readAt.getTime());
    const earlier = lastCheck ?? answers.saved.get(key);
    if (isEarlier(earlier)) {
      before.set(key, earlier);
    }
  }
  const slot = monthSlotOf(monthStart);
  await context.saveQuotes(
    storeConnectionId,
    [...answers.now]
      .filter(([, quote]) => quote.readAt >= monthStart)
      .map(([key, quote]) => ({ quoteKey: `${slot}:${key}`, ...quote })),
  );
  return before;
}

async function readStore(
  context: ReaderContext,
  access: FeeAccess,
  requested: ProductQuotes,
  now: Date,
): Promise<StoreReading> {
  const { storeConnectionId } = access;
  const product = await inItemCategory(context, access, requested);
  const askers = askersFor(context, access, product);
  const quoteKeys = [...askers.keys()];
  const saved = await context.findQuotes(storeConnectionId, quoteKeys);
  const reading = await readQuotes({
    quoteKeys,
    saved,
    now,
    readSince: product.readSince,
    ask: loggedAsk(context, storeConnectionId, askers),
    isResting: (quoteKey) =>
      (quoteKey.startsWith("shipping:") &&
        context.storesWithoutMercadoEnvios.isResting(storeConnectionId, now)) ||
      context.refusals.isResting(`${storeConnectionId}:${quoteKey}`, now),
  });
  await context.saveQuotes(storeConnectionId, reading.asked);
  const commissionKey = quoteKeys.find((key) => key.startsWith("commission:")) ?? null;
  const mercadoEnviosOff = context.storesWithoutMercadoEnvios.isResting(storeConnectionId, now);
  const keys = {
    commission: commissionKey,
    shipping: quoteKeys.filter((key) => key.startsWith("shipping:")),
  };
  const estimate = estimateFor(product);
  const gaps = {
    mercadoEnviosOff,
    incomplete: reading.unanswered.some((key) => !mercadoEnviosOff || !key.startsWith("shipping:")),
  };
  const current = storeReadingFrom(reading.quotes, keys, estimate, gaps);
  if (product.readSince === undefined) {
    return current;
  }
  const before = await quotesBeforeMonth(context, storeConnectionId, product.readSince, {
    now: reading.quotes,
    saved,
  });
  return { ...current, previousRates: storeReadingFrom(before, keys, estimate, gaps).rates };
}

/** A store that cannot be asked at all (its token unreadable) prices on the estimate. */
async function readStoreOrEstimate(
  context: ReaderContext,
  access: FeeAccess,
  product: ProductQuotes,
  now: Date,
): Promise<StoreReading> {
  try {
    return await readStore(context, access, product, now);
  } catch (error) {
    logger.warn("mercado_livre.fee_rates_unavailable", {
      storeConnectionId: access.storeConnectionId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return {
      rates: estimateFor(product),
      previousRates: estimateFor(product),
      liveCommission: false,
      liveShipping: false,
      mercadoEnviosOff: false,
      incomplete: true,
      used: [],
    };
  }
}

function oldestReadAt(readings: readonly StoreReading[]): string | null {
  const times = readings.flatMap((reading) => reading.used.map((quote) => quote.readAt.getTime()));
  return times.length === 0 ? null : new Date(Math.min(...times)).toISOString();
}

async function readRates(
  context: ReaderContext,
  tenantId: string,
  request: MercadoLivreRatesRequest,
): Promise<MercadoLivreRatesReading | null> {
  const now = new Date();
  const [stores, profile] = await Promise.all([
    context.findStores(tenantId, request.storeIds, now),
    context.findProfile(request.productId),
  ]);
  if (stores.length === 0 || profile === null) {
    return null;
  }
  const product = {
    profile,
    schedule: context.schedule,
    dimensions: packageDimensionsOf(profile.attributes),
    readSince: request.readSince,
    itemIds: request.itemIds ?? {},
  };
  // One store at a time: each asks up to nine values at once, never more.
  const readings: StoreReading[] = [];
  for (const store of stores) {
    readings.push(await readStoreOrEstimate(context, store, product, now));
  }
  const rates = costliestMercadoLivreRates(readings.map((reading) => reading.rates));
  if (rates === null) {
    return null;
  }
  const previousRates =
    request.readSince === undefined
      ? null
      : costliestMercadoLivreRates(readings.map((reading) => reading.previousRates));
  return {
    ...(previousRates === null ? {} : { previousRates }),
    rates,
    liveCommission: readings.every((reading) => reading.liveCommission),
    liveShipping: readings.every((reading) => reading.liveShipping),
    readAt: oldestReadAt(readings),
    mercadoEnviosOff: readings.some((reading) => reading.mercadoEnviosOff),
    incomplete: readings.some((reading) => reading.incomplete),
  };
}

/**
 * Reads a product's commission and shipping as the reseller's Mercado Livre stores charge them,
 * with each store's account; answers are kept a day (a week when Mercado Livre does not answer).
 * The reading is null when none of the stores is a connected Mercado Livre account or the product
 * is unknown.
 */
export function createMercadoLivreRatesReader(
  dependencies: MercadoLivreRatesDependencies,
): MercadoLivreRatesReader {
  const context: ReaderContext = {
    ...dependencies,
    // One try each: a store that does not answer prices on what was saved or on the estimate.
    config: { ...dependencies.config, retry: { ...dependencies.config.retry, retries: 0 } },
    refusals: createRefusalMemory(),
    storesWithoutMercadoEnvios: createRefusalMemory(MERCADO_ENVIOS_OFF_REST_MILLISECONDS),
  };
  return async (tenantId, request) => readRates(context, tenantId, request);
}
