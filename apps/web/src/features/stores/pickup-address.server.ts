import {
  clearPickupAddressCheck,
  findPickupAddressCheckTarget,
  type PickupAddressCheckTarget,
  recordPickupAddressCheck,
} from "@sellbridge/database/repositories";
import {
  readMercadoLivreAccountAddresses,
  readShopeeShopAddresses,
  setShopeePickupAndReturnAddress,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { withDeadline } from "@sellbridge/shared/deadline";
import { notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { StorePickupAddressResult } from "@sellbridge/shared/store-pickup-address";
import { database } from "@/lib/server/database";
import { mercadoLivreApiConfig, shopeeApiConfig, tokenCipher } from "@/lib/server/marketplaces";
import {
  checksPickupAddress,
  judgeStorePickupAddress,
  type PickupAddressCalls,
} from "./pickup-address-check";

/**
 * How long choosing a supplier or connecting waits for the check; past it, the check still
 * finishes and the stores page shows its verdict on the next load.
 */
const CHECK_DEADLINE_MILLISECONDS = 5000;

/** A store checked this recently answers with its verdict: repeated taps spend no marketplace quota. */
const RECHECK_INTERVAL_MILLISECONDS = 15_000;

function callsFor(credentials: StoreCredentials): PickupAddressCalls {
  return {
    readShopeeAddresses: async () => readShopeeShopAddresses(shopeeApiConfig, credentials),
    makeShopeePickupAndReturn: async (addressId) =>
      setShopeePickupAndReturnAddress(shopeeApiConfig, credentials, addressId),
    readMercadoLivreAddresses: async () =>
      readMercadoLivreAccountAddresses(mercadoLivreApiConfig, credentials),
  };
}

async function checkTarget(
  target: PickupAddressCheckTarget,
): Promise<StorePickupAddressResult | null> {
  if (target.suppliers.length === 0) {
    await clearPickupAddressCheck(database, target.id);
    return null;
  }
  const verdict = await judgeStorePickupAddress(
    target,
    callsFor({
      externalShopId: target.externalShopId,
      accessToken: tokenCipher.decrypt(target.accessTokenEnc),
    }),
  );
  const result = await recordPickupAddressCheck(database, {
    storeConnectionId: target.id,
    ...verdict,
    now: new Date(),
  });
  logger.info("store.pickup_address_checked", {
    storeConnectionId: target.id,
    result,
    applied: verdict.applied,
  });
  return result;
}

/**
 * After a store's suppliers change or the store connects: makes its supplier's address the pickup
 * and return address where the marketplace lets SellBridge, and records what the reseller still
 * has to do. Never stops the step that called it: a slow or failed check is logged.
 */
export async function checkPickupAddressAfterChange(
  storeConnectionId: string,
  tenantId: string | null,
): Promise<void> {
  try {
    const target = await findPickupAddressCheckTarget(database, storeConnectionId, tenantId);
    if (target === null || !checksPickupAddress(target.marketplace)) {
      return;
    }
    await withDeadline(checkTarget(target), CHECK_DEADLINE_MILLISECONDS, "Endereço de coleta");
  } catch (error) {
    logger.warn("store.pickup_address_after_change_failed", { storeConnectionId, error });
  }
}

/**
 * "Já cadastrei": reads the store again now and returns the new verdict.
 *
 * @throws {AppError} NOT_FOUND when the store is not a connected Shopee or Mercado Livre store of
 * the tenant, or sells no supplier.
 */
export async function recheckPickupAddressForTenant(
  tenantId: string,
  storeConnectionId: string,
): Promise<StorePickupAddressResult> {
  const target = await findPickupAddressCheckTarget(database, storeConnectionId, tenantId);
  if (target === null || !checksPickupAddress(target.marketplace)) {
    throw notFoundError("Esta loja está desconectada. Vá em Lojas e toque em Reconectar.");
  }
  const last = target.lastCheck;
  if (last !== null && Date.now() - last.checkedAt.getTime() < RECHECK_INTERVAL_MILLISECONDS) {
    return last.result;
  }
  const result = await checkTarget(target);
  if (result === null) {
    throw notFoundError("Esta loja ainda não tem fornecedor. Escolha um fornecedor para ela.");
  }
  return result;
}
