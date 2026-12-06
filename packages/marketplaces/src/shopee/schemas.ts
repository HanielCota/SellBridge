import { z } from "zod";

/**
 * Shapes of the Shopee Open Platform v2 responses the connector reads, field by field from the
 * official reference (docs/marketplaces/shopee.md). Only the fields used are declared; zod drops
 * the rest.
 */

/**
 * Every response carries `request_id`, `error` (empty on success) and `message`; most put the
 * payload in `response`, while the token and shop-info calls answer at the top level.
 */
const ENVELOPE_TEXT_LENGTHS = { requestId: 100, error: 200, message: 2000 } as const;

/**
 * An envelope text: the reference types it as a string and does not say whether it can come as
 * null, so null reads as absent; a longer text is cut, never refused. Refusing either made a
 * successful answer read as "not JSON".
 */
function envelopeText(maxLength: number) {
  return z
    .string()
    .nullish()
    .transform((text) =>
      text === null || text === undefined ? undefined : text.slice(0, maxLength),
    );
}

export const envelopeSchema = z.object({
  request_id: envelopeText(ENVELOPE_TEXT_LENGTHS.requestId),
  error: envelopeText(ENVELOPE_TEXT_LENGTHS.error),
  message: envelopeText(ENVELOPE_TEXT_LENGTHS.message),
});

export type ShopeeEnvelope = z.infer<typeof envelopeSchema>;

/** GetAccessToken and RefreshAccessToken ("Authorization and Authentication"). */
export const tokenSchema = z.object({
  access_token: z.string().min(1).max(500),
  refresh_token: z.string().min(1).max(500),
  /** Validity of the access token in seconds (4 hours). */
  expire_in: z.number().int().positive(),
  /** Returned by RefreshAccessToken: the shop the pair belongs to. */
  shop_id: z.number().int().nonnegative().optional(),
});

/** v2.shop.get_shop_info. */
export const shopInfoSchema = z.object({
  shop_name: z.string().max(200),
  region: z.string().max(10),
  /** NORMAL, BANNED or FROZEN. */
  status: z.string().max(40),
});
