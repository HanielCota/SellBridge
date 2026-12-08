import { billingRules } from "@/features/billing/billing-config.server";
import { findNewStoreBlock } from "@/features/billing/billing.server";
import { randomBytes } from "node:crypto";
import {
  assertActiveSupplier,
  assertSupplierStoreOpen,
  consumeOAuthState,
  findOAuthStateProfile,
  createOAuthState,
  findOnboardingProfile,
  findStoreAwaitingReconnection,
  hasLiveStoreConnection,
  isUserEmailVerified,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import {
  hasMarketplaceCause,
  isMarketplaceError,
  type MarketplaceId,
} from "@sellbridge/marketplaces";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { marketplaceSchema } from "@sellbridge/shared/schemas";
import { z } from "zod";
import { PROFILE_HEADER, requestedProfileOf } from "@/lib/profile-param";
import { database } from "@/lib/server/database";
import { appOriginFor } from "@/lib/server/app-origin";
import {
  connectors,
  oauthAuthorizationUrl,
  oauthCallbackUrl,
  tokenCipher,
} from "@/lib/server/marketplaces";
import { recordImpersonatedCall } from "@/lib/server/impersonation";
import { enqueueStoreOrderCatchUp } from "@/lib/server/queues";
import {
  findLiveSession,
  requireSellerRequest,
  type TenantSession,
} from "@/lib/server/tenant-session";
import { checkBuyerAddressAfterConnect } from "./buyer-address.server";
import type { StoreConnectErrorCode } from "./store-connect-errors";

const STATE_TTL_MILLISECONDS = 10 * 60 * 1000;

/** Stays on the trusted host of `request`, where the session cookie lives. */
function redirectTo(request: Request, path: string, params: Record<string, string> = {}): Response {
  const url = new URL(path, appOriginFor(request.url));
  const profile = requestedProfileOf(request);
  if (profile !== null) {
    url.searchParams.set("perfil", profile);
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return Response.redirect(url.toString(), 302);
}

/**
 * The stores page shows a fixed message for each code: free text in the URL would let any link
 * put its own words inside the app's own interface.
 */
function storesPageWithError(request: Request, code: StoreConnectErrorCode): Response {
  return redirectTo(request, "/lojas", { erro: code });
}

type ConnectStep = "start" | "callback";

interface RefusalContext {
  readonly step: ConnectStep;
  readonly marketplace: MarketplaceId | null;
  readonly tenantId: string;
  /** Codes and field names only: never a token, a shop name or a query value. */
  readonly detail?: Readonly<Record<string, string>>;
}

/** Every refusal leaves one line in Admin › Problemas › Registros, so support can tell why. */
function refuseConnect(
  request: Request,
  reason: StoreConnectErrorCode,
  context: RefusalContext,
): Response {
  logger.warn("store.connect_refused", {
    step: context.step,
    marketplace: context.marketplace,
    tenantId: context.tenantId,
    reason,
    ...context.detail,
  });
  return storesPageWithError(request, reason);
}

/** A session lost on the way back from the consent page would otherwise end on login silently. */
function loginToConnect(
  request: Request,
  step: ConnectStep,
  marketplace: MarketplaceId | null,
): Response {
  logger.warn("store.connect_needs_login", { step, marketplace });
  return redirectTo(request, "/login", { redirect: "/lojas" });
}

const LOGGABLE_CODE_PATTERN = /^[\w.-]{1,64}$/;

/** A marketplace's own code (`access_denied`) is logged as is; anything else is not echoed. */
function loggableCode(value: string): string {
  return LOGGABLE_CODE_PATTERN.test(value) ? value : "(unrecognized)";
}

/** The parameter names of a callback that could not be read, to spot a changed answer. */
function callbackParameterNames(request: Request): string {
  const names = [...new URL(request.url).searchParams.keys()].map(loggableCode);
  return [...new Set(names)].toSorted().join(",");
}

/** Shopee refuses shops that have not finished Seller Registration in its Seller Center. */
const SELLER_REGISTRATION_REFUSALS = ["error_kyc_auth", "common.error_kyc_auth"] as const;

function isSellerRegistrationRefusal(error: unknown): boolean {
  return SELLER_REGISTRATION_REFUSALS.some((cause) => hasMarketplaceCause(error, cause));
}

function connectErrorCode(error: unknown): StoreConnectErrorCode {
  if (isMarketplaceError(error)) {
    return isSellerRegistrationRefusal(error) ? "seller_registration" : "marketplace";
  }
  if (isAppError(error) && error.code === "CONFLICT") {
    return "shop_in_use";
  }
  return isAppError(error) && error.code === "FORBIDDEN" ? "plan_limit" : "failed";
}

function parseMarketplace(value: string | undefined): MarketplaceId | null {
  const parsed = marketplaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function requestWithProfile(request: Request, profile: string): Request {
  const url = new URL(request.url);
  url.searchParams.set("perfil", profile);
  const headers = new Headers(request.headers);
  headers.set(PROFILE_HEADER, profile);
  return new Request(url, { headers });
}

async function tenantOrLogin(request: Request, marketplace?: MarketplaceId) {
  let scopedRequest = request;
  try {
    if (marketplace !== undefined) {
      const account = await findLiveSession(request.headers);
      if (!account) {
        return null;
      }
      const state = new URL(request.url).searchParams.get("state");
      const profile =
        state === null
          ? null
          : await findOAuthStateProfile(database, {
              state,
              marketplace,
              userId: account.user.id,
            });
      if (profile !== null) {
        scopedRequest = requestWithProfile(request, profile);
      }
    }
    return {
      ...(await requireSellerRequest(scopedRequest)),
      profileSlug: requestedProfileOf(scopedRequest),
    };
  } catch (error) {
    if (isAppError(error) && error.code === "UNAUTHORIZED") {
      return null;
    }
    throw error;
  }
}

const startQuerySchema = z.object({
  fornecedor: z.uuid().optional(),
  /** Set by the "Reconectar" button: an existing shop never needs a free plan slot. */
  reconectar: z.literal("1").optional(),
});

function isReconnection(request: Request): boolean {
  const query = startQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  return query.success && query.data.reconectar === "1";
}

/**
 * The supplier the new shop sells: the one picked on the stores page (`?fornecedor=`), else the
 * one picked during onboarding. Null leaves the shop pending; undefined means the picked one is
 * gone, inactive or closed.
 */
async function supplierForNewShop(
  request: Request,
  tenantId: string,
): Promise<string | null | undefined> {
  const query = startQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const picked = query.success ? query.data.fornecedor : undefined;
  if (picked === undefined) {
    const profile = await findOnboardingProfile(database, tenantId);
    if (profile.productSourceMode === "own") return null;
    if (profile.starterSupplier?.active === false) return undefined;
    return profile.starterSupplier?.id ?? null;
  }
  try {
    await assertActiveSupplier(database, picked);
    await assertSupplierStoreOpen(database, picked);
  } catch (error) {
    if (isAppError(error) && (error.code === "NOT_FOUND" || error.code === "CONFLICT")) {
      return undefined;
    }
    throw error;
  }
  return picked;
}

/** GET /api/oauth/:marketplace/start: creates a one-time state and redirects to the consent page. */
export async function handleOAuthStart(request: Request, marketplaceParam: string | undefined) {
  const session = await tenantOrLogin(request);
  if (!session) {
    return loginToConnect(request, "start", parseMarketplace(marketplaceParam));
  }
  const marketplace = parseMarketplace(marketplaceParam);
  const refusal = { step: "start", marketplace, tenantId: session.tenantId } as const;
  if (!marketplace) {
    return refuseConnect(request, "unknown_marketplace", refusal);
  }
  const connector = connectors[marketplace];
  if (!connector.isConfigured()) {
    return refuseConnect(request, "unavailable", refusal);
  }
  // Checked again on the way back; here it spares a consent page that would end refused.
  const block = isReconnection(request) ? null : await findNewStoreBlock(session.tenantId);
  if (block !== null) {
    const reason = block.kind === "choose_plan" ? "plan_required" : "plan_limit";
    return refuseConnect(request, reason, refusal);
  }
  const supplierId = await supplierForNewShop(request, session.tenantId);
  if (supplierId === undefined) {
    return refuseConnect(request, "supplier_unavailable", refusal);
  }
  const state = randomBytes(24).toString("base64url");
  // PKCE verifier (RFC 7636): ignored by marketplaces that do not use it.
  const codeVerifier = randomBytes(48).toString("base64url");
  await createOAuthState(database, {
    state,
    tenantId: session.tenantId,
    marketplace,
    codeVerifier,
    ttlMilliseconds: STATE_TTL_MILLISECONDS,
    supplierId,
  });
  const authorizationUrl = oauthAuthorizationUrl(marketplace, {
    state,
    redirectUri: oauthCallbackUrl(marketplace),
    codeVerifier,
  });
  const url = new URL(authorizationUrl);
  return Response.redirect(url, 302);
}

// The refusal is read first: TikTok Shop sends `code=null&error=auth_denied` together. Shopee
// sends the authorized shop with the code (`shop_id`), and its token call needs it.
const callbackQuerySchema = z.union([
  z.object({ error: z.string().min(1), state: z.string().optional() }),
  z.object({
    code: z.string().min(1),
    state: z.string().min(1),
    shop_id: z
      .string()
      .regex(/^\d{1,19}$/)
      .optional(),
  }),
]);

interface ConnectStoreInput {
  tenantId: string;
  userId: string;
  marketplace: MarketplaceId;
  code: string;
  /** The shop the marketplace named with the code, when it does (Shopee). */
  externalShopId: string | null;
  codeVerifier: string | null;
  supplierId: string | null;
  /** Must match the redirect URI the consent was issued for. */
  redirectUri: string;
}

/**
 * Reconnecting a shop the account has is always allowed; a new one needs a confirmed e-mail
 * (item 26.b, L1).
 */
async function mayConnectShop(input: ConnectStoreInput, externalShopId: string) {
  if (await isUserEmailVerified(database, input.userId)) {
    return true;
  }
  const shop = { tenantId: input.tenantId, marketplace: input.marketplace, externalShopId };
  return hasLiveStoreConnection(database, shop);
}

/**
 * Exchanges the authorization code and saves the store with its tokens encrypted at rest; null
 * when the shop is new and the e-mail is not confirmed yet.
 */
async function connectStore(input: ConnectStoreInput) {
  const { tokens, shop } = await connectors[input.marketplace].exchangeCode({
    code: input.code,
    redirectUri: input.redirectUri,
    codeVerifier: input.codeVerifier ?? undefined,
    externalShopId: input.externalShopId ?? undefined,
  });
  if (!(await mayConnectShop(input, shop.externalShopId))) {
    return null;
  }
  // Read before the save, which turns the store back to connected.
  const awaiting = await findStoreAwaitingReconnection(
    database,
    input.marketplace,
    shop.externalShopId,
  );
  const store = await upsertStoreConnection(database, {
    billing: billingRules(),
    tenantId: input.tenantId,
    marketplace: input.marketplace,
    externalShopId: shop.externalShopId,
    shopName: shop.shopName,
    accessTokenEnc: tokenCipher.encrypt(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? tokenCipher.encrypt(tokens.refreshToken) : null,
    expiresAt: tokens.expiresAt,
    supplierId: input.supplierId,
  });

  if (awaiting?.id === store.id) {
    await requestOrderCatchUp(store.id, awaiting.connectedAt);
  }

  await checkBuyerAddressAfterConnect(store, {
    externalShopId: shop.externalShopId,
    accessToken: tokens.accessToken,
  });
  return store;
}

/**
 * How far back a reconnected store's sales are read. Its notifications are closed while it has
 * no access, so this reading is what brings them in; a month covers a store left expired for
 * weeks, where the old wait for the reconnection gave up after a day.
 */
const ORDER_CATCH_UP_WINDOW_MILLISECONDS = 30 * 24 * 60 * 60 * 1000;

/** Never before the store was first connected: older sales were never the reseller's here. */
export function orderCatchUpSince(firstConnectedAt: Date, now: Date): Date {
  const windowStart = now.getTime() - ORDER_CATCH_UP_WINDOW_MILLISECONDS;
  return new Date(Math.max(firstConnectedAt.getTime(), windowStart));
}

/** The store is connected either way; a failed request is logged with the store to retry it. */
async function requestOrderCatchUp(storeConnectionId: string, firstConnectedAt: Date) {
  const since = orderCatchUpSince(firstConnectedAt, new Date()).toISOString();
  try {
    await enqueueStoreOrderCatchUp({ storeConnectionId, since });
  } catch (error) {
    logger.error("store.order_catch_up_not_queued", { storeConnectionId, since, error });
  }
}

/** GET /api/oauth/:marketplace/callback: validates state, exchanges the code and stores encrypted tokens. */
export async function handleOAuthCallback(
  originalRequest: Request,
  marketplaceParam: string | undefined,
) {
  const session = await tenantOrLogin(
    originalRequest,
    parseMarketplace(marketplaceParam) ?? undefined,
  );
  const request = session?.profileSlug
    ? requestWithProfile(originalRequest, session.profileSlug)
    : originalRequest;
  if (!session) {
    return loginToConnect(request, "callback", parseMarketplace(marketplaceParam));
  }
  const marketplace = parseMarketplace(marketplaceParam);
  const refusal = { step: "callback", marketplace, tenantId: session.tenantId } as const;
  if (!marketplace) {
    return refuseConnect(request, "unknown_marketplace", refusal);
  }
  const query = callbackQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) {
    const detail = { parameters: callbackParameterNames(request) };
    return refuseConnect(request, "invalid_response", { ...refusal, detail });
  }
  if ("error" in query.data) {
    const detail = { marketplaceError: loggableCode(query.data.error) };
    return refuseConnect(request, "cancelled", { ...refusal, detail });
  }
  const stateRecord = await consumeOAuthState(database, {
    state: query.data.state,
    tenantId: session.tenantId,
    marketplace,
  });
  // Unknown, already used, past its ten minutes or issued to another account: one answer.
  if (!stateRecord) {
    return refuseConnect(request, "expired", refusal);
  }

  return completeOAuthConnection(request, marketplace, session, {
    code: query.data.code,
    externalShopId: query.data.shop_id ?? null,
    ...stateRecord,
  });
}

async function completeOAuthConnection(
  request: Request,
  marketplace: MarketplaceId,
  session: TenantSession,
  stateRecord: {
    code: string;
    externalShopId: string | null;
    codeVerifier: string | null;
    supplierId: string | null;
  },
) {
  // A visit may connect or reconnect it, under the admin's name; nothing is saved when that
  // trail fails (its refusal is not a plan limit, so it is answered here).
  try {
    await recordImpersonatedCall({
      impersonatedBy: session.impersonatedBy,
      customerId: session.userId,
      functionName: "stores.connect",
      method: "POST",
    });
  } catch (error) {
    logger.warn("store.connect_not_recorded", {
      tenantId: session.tenantId,
      marketplace,
      reason: "failed",
      error,
    });
    return storesPageWithError(request, "failed");
  }
  try {
    const store = await connectStore({
      tenantId: session.tenantId,
      userId: session.userId,
      marketplace,
      code: stateRecord.code,
      externalShopId: stateRecord.externalShopId,
      codeVerifier: stateRecord.codeVerifier,
      supplierId: stateRecord.supplierId,
      redirectUri: oauthCallbackUrl(marketplace),
    });
    if (store === null) {
      logger.info("store.connect_needs_verified_email", {
        tenantId: session.tenantId,
        marketplace,
      });
      return storesPageWithError(request, "email_not_verified");
    }
    logger.info("store.connected", {
      tenantId: session.tenantId,
      marketplace,
      storeConnectionId: store.id,
    });
    return redirectTo(request, "/lojas", { conectada: store.id });
  } catch (error) {
    return failedConnection(request, { tenantId: session.tenantId, marketplace }, error);
  }
}

/** A refusal the marketplace or the plan explains is a warning; anything else is a bug. */
function failedConnection(
  request: Request,
  context: { tenantId: string; marketplace: MarketplaceId },
  error: unknown,
): Response {
  const reason = connectErrorCode(error);
  const log = reason === "failed" ? logger.error : logger.warn;
  // The parameter names tell a Shopee main account (`main_account_id`) from a shop.
  log("store.connect_failed", {
    ...context,
    reason,
    parameters: callbackParameterNames(request),
    error,
  });
  return storesPageWithError(request, reason);
}
