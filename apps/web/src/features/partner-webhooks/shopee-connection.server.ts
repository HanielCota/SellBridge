import { createHash, randomBytes } from "node:crypto";
import {
  claimPartnerShopeeConnection,
  createPartnerShopeeConnection,
  findLatestAcceptedTermsVersion,
  findPartnerShopeeConnectionByState,
  finishPartnerShopeeConnection,
  listConnectedShopeeShops,
  type PartnerShopeeConnection,
} from "@sellbridge/database/repositories";
import type { PartnerConnectionFailure } from "@sellbridge/database/schema";
import { isMarketplaceError } from "@sellbridge/marketplaces";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { billingRules } from "@/features/billing/billing-config.server";
import {
  requireLinkedStudent,
  type PartnerCaller,
} from "@/features/partner-accounts/partner-consents.server";
import { shopeeShopUrl } from "@/features/partner-accounts/partner-account-status.server";
import { ApiProblemError } from "@/features/public-api/problem";
import { database } from "@/lib/server/database";
import {
  connectors,
  oauthAuthorizationUrl,
  oauthCallbackUrl,
  tokenCipher,
} from "@/lib/server/marketplaces";
import { saveConnectedStore } from "@/features/stores/save-connected-store.server";
import {
  isBannedShopRefusal,
  isSellerRegistrationRefusal,
} from "@/features/stores/shopee-connect-refusals";
import { enqueuePartnerEvent } from "./enqueue.server";
import { isAllowedPartnerAddress } from "./partner-origin.server";

const CONNECTION_LIFETIME_MS = 15 * 60 * 1000;

export function hashConnectionState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

export type StartedShopeeConnection =
  | { status: "already_connected"; storeId: string; shopUrl: string }
  | { connectionId: string; authorizationUrl: string; expiresAt: Date };

/**
 * Starts a Shopee authorization for a student with no SellBridge session, or reports the shop
 * she already connected.
 *
 * @throws {ApiProblemError} `return_url_not_allowed`, `subject_not_found`,
 *   `account_needs_support`, `owner_confirmation_required`, `terms_not_accepted`, or `upstream_error` when Shopee is not
 *   configured here.
 */
export async function startPartnerShopeeConnection(input: {
  subject: string;
  returnUrl: string;
  developerApiKeyId: string;
  caller: PartnerCaller;
  now: Date;
}): Promise<StartedShopeeConnection> {
  if (!isAllowedPartnerAddress(input.returnUrl)) {
    throw new ApiProblemError({
      status: 422,
      code: "return_url_not_allowed",
      detail: "Use um endereço de retorno no domínio da Loja Pronta liberado na ponte.",
    });
  }
  const owner = await requireLinkedStudent(input.subject, input.caller);
  if ((await findLatestAcceptedTermsVersion(database, owner.userId)) !== TERMS_VERSION) {
    throw new ApiProblemError({
      status: 412,
      code: "terms_not_accepted",
      detail:
        "A aluna ainda não aceitou os termos atuais. Chame POST /accounts/{subject}/consents.",
    });
  }
  const [connected] = await listConnectedShopeeShops(database, owner.organizationId);
  if (connected !== undefined) {
    return {
      status: "already_connected",
      storeId: connected.storeId,
      shopUrl: shopeeShopUrl(connected.shopId),
    };
  }
  if (!connectors.shopee.isConfigured()) {
    throw new ApiProblemError({
      status: 502,
      code: "upstream_error",
      detail: "A ligação com a Shopee está indisponível agora. Tente de novo mais tarde.",
    });
  }
  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const connection = await createPartnerShopeeConnection(database, {
    developerApiKeyId: input.developerApiKeyId,
    subject: input.subject,
    organizationId: owner.organizationId,
    userId: owner.userId,
    stateHash: hashConnectionState(state),
    codeVerifier,
    returnUrl: input.returnUrl,
    expiresAt: new Date(input.now.getTime() + CONNECTION_LIFETIME_MS),
  });
  return {
    connectionId: connection.id,
    authorizationUrl: oauthAuthorizationUrl("shopee", {
      state,
      redirectUri: oauthCallbackUrl("shopee"),
      codeVerifier,
    }),
    expiresAt: connection.expiresAt,
  };
}

/** The partner connection a Shopee callback belongs to; null for the usual signed-in flow. */
export async function findPartnerConnectionForCallback(
  request: Request,
): Promise<PartnerShopeeConnection | null> {
  const state = new URL(request.url).searchParams.get("state");
  if (state === null || state === "") {
    return null;
  }
  return findPartnerShopeeConnectionByState(database, hashConnectionState(state));
}

function returnTo(
  connection: PartnerShopeeConnection,
  result: { result: "connected" } | { result: "failed"; reason: PartnerConnectionFailure },
): Response {
  const url = new URL(connection.returnUrl);
  url.searchParams.set("connection", connection.id);
  url.searchParams.set("result", result.result);
  if (result.result === "failed") {
    url.searchParams.set("reason", result.reason);
  }
  return Response.redirect(url, 302);
}

/** Only for a connection this callback claimed: one that is already final stays as it is. */
async function failConnection(
  connection: PartnerShopeeConnection,
  reason: PartnerConnectionFailure,
): Promise<Response> {
  const now = new Date();
  await database.transaction(async (transaction) => {
    await finishPartnerShopeeConnection(transaction, connection.id, {
      status: "failed",
      failureReason: reason,
      now,
    });
    await enqueuePartnerEvent(
      transaction,
      {
        type: "store.connection_failed",
        subject: connection.subject,
        organizationId: connection.organizationId,
        data: { connectionId: connection.id, reason },
      },
      connection.developerApiKeyId,
    );
  });
  logger.warn("partner_shopee.connect_failed", { connectionId: connection.id, reason });
  return returnTo(connection, { result: "failed", reason });
}

function connectFailureReason(error: unknown): PartnerConnectionFailure {
  if (isAppError(error) && error.code === "CONFLICT") {
    return "shop_in_other_account";
  }
  if (isSellerRegistrationRefusal(error)) {
    return "seller_registration";
  }
  if (isBannedShopRefusal(error)) {
    return "shop_banned";
  }
  if (isMarketplaceError(error) && /region|country|not.?br/i.test(error.message)) {
    return "not_brazil";
  }
  return "error";
}

async function saveShop(connection: PartnerShopeeConnection, code: string, shopId: string | null) {
  const { tokens, shop } = await connectors.shopee.exchangeCode({
    code,
    redirectUri: oauthCallbackUrl("shopee"),
    codeVerifier: connection.codeVerifier,
    externalShopId: shopId ?? undefined,
  });
  const store = await saveConnectedStore({
    billing: billingRules(),
    tenantId: connection.organizationId,
    marketplace: "shopee",
    externalShopId: shop.externalShopId,
    shopName: shop.shopName,
    accessTokenEnc: tokenCipher.encrypt(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? tokenCipher.encrypt(tokens.refreshToken) : null,
    expiresAt: tokens.expiresAt,
    supplierId: null,
  });
  return { store, shop };
}

/**
 * The Shopee callback of a partner connection: saves the shop for the student's organization and
 * sends her straight back to Loja Pronta, never to a SellBridge page.
 */
export async function completePartnerShopeeConnection(
  request: Request,
  pending: PartnerShopeeConnection,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const connection = await claimPartnerShopeeConnection(database, pending.stateHash, new Date());
  if (connection === null) {
    if (pending.status === "connected") {
      return returnTo(pending, { result: "connected" });
    }
    return returnTo(pending, { result: "failed", reason: pending.failureReason ?? "expired" });
  }
  if (connection.expiresAt <= new Date()) {
    return failConnection(connection, "expired");
  }
  const code = params.get("code");
  if (params.get("error") !== null || code === null || code === "") {
    return failConnection(connection, "denied");
  }
  const shopId = params.get("shop_id");
  try {
    const { store, shop } = await saveShop(connection, code, shopId);
    await database.transaction(async (transaction) => {
      await finishPartnerShopeeConnection(transaction, connection.id, {
        status: "connected",
        storeId: store.id,
        now: new Date(),
      });
      await enqueuePartnerEvent(
        transaction,
        {
          type: "store.connected",
          subject: connection.subject,
          organizationId: connection.organizationId,
          data: {
            connectionId: connection.id,
            storeId: store.id,
            shopId: shop.externalShopId,
            shopName: shop.shopName,
            shopUrl: shopeeShopUrl(shop.externalShopId),
          },
        },
        connection.developerApiKeyId,
      );
    });
    logger.info("partner_shopee.connected", { connectionId: connection.id, storeId: store.id });
    return returnTo(connection, { result: "connected" });
  } catch (error) {
    logger.warn("partner_shopee.connect_error", { connectionId: connection.id, error });
    return failConnection(connection, connectFailureReason(error));
  }
}
