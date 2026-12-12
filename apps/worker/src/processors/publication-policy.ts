import type { Database } from "@sellbridge/database";
import { type TargetForPublishing } from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  finalFailureMessage,
  isRetryableError,
  type PublishProductInput,
  type StoreCredentials,
  refusalFixedBy,
} from "@sellbridge/marketplaces";
import { colorInBlingName } from "@sellbridge/marketplaces/bling";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { unavailableMessage, unavailableReason } from "@sellbridge/shared/catalog-availability";
import {
  STORE_SUPPLIER_CHANGED_MESSAGE,
  storeSupplierRefusal,
} from "@sellbridge/shared/store-supplier";
import { logger } from "@sellbridge/shared/logger";
import { readProductFiscal } from "@sellbridge/shared/product-fiscal";
import { shippingWeightGrams } from "@sellbridge/shared/shipping-weight";
import {
  readShopeeAttributeAnswers,
  type ShopeeAttributeAnswer,
} from "@sellbridge/shared/shopee-attributes";
import { youtubeVideoId } from "@sellbridge/shared/product-sale-terms";
import { SUPPLIER_WITHOUT_RECEIVING_MESSAGE } from "@sellbridge/shared/receiving-rules";
import { resolveStoreCredentials } from "../lib/store-access.ts";
import type { JobContext } from "../lib/job-context.ts";
import { type AiCoverDependencies } from "./listing-ai-cover.ts";
import { type AiTextDependencies } from "./listing-ai-text.ts";
import { unitsToSend } from "./publication-stock.ts";

export interface PublishDependencies {
  database: Database;
  connectors: ConnectorRegistry<"publishProduct" | "publishShopeeModels" | "updateStockPrice">;
  cipher: TokenCipher;
  /** Waits for the per-store rate limit before calling the marketplace. */
  acquireRateLimit: (key: string) => Promise<void>;
  /** Sellable units never offered on marketplaces (STOCK_SAFETY_UNITS). */
  safetyUnits: number;
  /** Units Shopee listings show on top of the real ones (SHOPEE_SHOWCASE_UNITS). */
  showcaseUnits: number;
  /** Makes the AI cover a listing goes out with; without it, listings keep their photos. */
  aiCover?: AiCoverDependencies | undefined;
  /** Writes the AI title and description a listing goes out with; without it, listings keep their text. */
  aiText?: AiTextDependencies | undefined;
}

/** `not_pending`: another job owns the target, or it already failed or is paused. */
export type PublishOutcome =
  | "published"
  | "paused"
  | "already_published"
  | "not_pending"
  | "waiting_for_cover"
  | "waiting_for_text";

const UNEXPECTED_FAILURE_REASON =
  "A publicação falhou por um erro do SellBridge. Clique em Tentar de novo; se continuar, fale com o suporte.";

/** Only connected stores with an access token can receive new listings. */
export function publishingCredentials(
  dependencies: PublishDependencies,
  row: TargetForPublishing,
): StoreCredentials | null {
  if (row.store.status !== "connected") {
    return null;
  }
  return resolveStoreCredentials(dependencies.cipher, row.store);
}

/**
 * The colour and size the reseller confirmed when she grouped separate products fill the sheet
 * where the supplier left them empty, so a Mercado Livre family tells its items apart. They come
 * before the colour guessed from the Bling name, so the item matches the option she confirmed.
 */
function attributesWithConfirmedOptions(row: TargetForPublishing): Record<string, string> {
  const stored = row.product.mercadoLivreAttributes;
  const confirmed = { COLOR: row.listing.variantColor, SIZE: row.listing.variantSize };
  const missing = Object.entries(confirmed).flatMap(([key, value]) =>
    value === null || (stored[key] ?? "").trim() !== "" ? [] : [[key, value] as const],
  );
  return attributesWithNamedColor({
    ...row.product,
    mercadoLivreAttributes: { ...stored, ...Object.fromEntries(missing) },
  });
}

/**
 * The product's sheet, with the colour its Bling name gives when the sheet has none: a Bling
 * variation imported as a product of its own names its colour only there. The supplier's own
 * colour always wins.
 */
function attributesWithNamedColor(product: TargetForPublishing["product"]): Record<string, string> {
  const stored = product.mercadoLivreAttributes;
  if ((stored.COLOR ?? "").trim() !== "") {
    return stored;
  }
  const color = colorInBlingName(product.title);
  if (color === null) {
    return stored;
  }
  logger.info("publish_listing.color_from_name", { productId: product.id });
  return { ...stored, COLOR: color };
}

/** What the reseller answered for Shopee; unreadable stored answers are logged and dropped. */
function shopeeAnswers(row: TargetForPublishing): ShopeeAttributeAnswer[] {
  const answers = readShopeeAttributeAnswers(row.listing.shopeeAttributeAnswers);
  if (answers === null) {
    logger.warn("publish_listing.shopee_answers_unreadable", { listingId: row.listing.id });
    return [];
  }
  return answers;
}

export function toPublishProductInput(
  row: TargetForPublishing,
  dependencies: PublishDependencies,
): PublishProductInput {
  const fiscal = readProductFiscal(row.product.fiscal);
  return {
    idempotencyKey: row.target.idempotencyKey,
    title: row.listing.title,
    description: row.listing.description,
    priceCents: row.listing.priceCents,
    stock: unitsToSend(row, dependencies),
    sku: row.product.sku,
    // The gallery the reseller picked with AI photos wins over the supplier's.
    imageUrls: row.listing.imageUrls ?? row.product.imageUrls,
    mercadoLivreAttributes: attributesWithConfirmedOptions(row),
    shopeeAttributeAnswers: shopeeAnswers(row),
    shopeeCategoryId: row.shopeeCategoryId,
    mercadoLivreCategoryId: row.product.mercadoLivreCategoryId,
    saleTerms: {
      warrantyType: row.product.warrantyType,
      warrantyDays: row.product.warrantyDays,
      madeToOrderDays: row.product.madeToOrderDays,
    },
    videoId: row.product.videoUrl === null ? null : youtubeVideoId(row.product.videoUrl),
    // The packed weight the fee model prices shipping on, else the product's own (shipping-weight.ts).
    packageWeightGrams: shippingWeightGrams({
      mercadoLivreAttributes: row.product.mercadoLivreAttributes,
      netWeightGrams: fiscal.netWeightGrams,
    }),
    productFiscal: { ncm: fiscal.ncm, origin: fiscal.origin, unit: fiscal.unit, cest: fiscal.cest },
    familyName: row.familyName,
    familyOptional: row.familyFromSelection,
  };
}

/**
 * A product deactivated after the job was queued is not sent, nor one whose shop stopped selling
 * its supplier meanwhile, nor one whose supplier the receiving-account rule now hides.
 */
export function sellableRefusal(row: TargetForPublishing): string | null {
  if (row.target.pauseRequested) {
    return "Esta publicação foi interrompida. Reative o produto e publique de novo.";
  }

  const reason = unavailableReason(row.availability);

  if (reason !== null) {
    return unavailableMessage(reason);
  }

  if (
    row.source.catalogKind === "supplier" &&
    storeSupplierRefusal(row.storeSupplierIds, row.product.supplierId) === "other_supplier"
  ) {
    return STORE_SUPPLIER_CHANGED_MESSAGE;
  }

  if (!row.supplierReceivingRuleMet) {
    return SUPPLIER_WITHOUT_RECEIVING_MESSAGE;
  }

  return null;
}

export function publicationFailure(job: JobContext, error: unknown) {
  const retryable = isRetryableError(error);
  const retriesRanOut = retryable && job.attemptsMade + 1 >= job.maxAttempts;
  const reason = finalFailureMessage(error, { retriesRanOut, fallback: UNEXPECTED_FAILURE_REASON });
  return { reason, final: !retryable || retriesRanOut, fixedBy: refusalFixedBy(error) };
}
