import type { Transaction } from "@sellbridge/database";
import {
  clearPickupAddressCheck,
  type PickupAddressCheckTarget,
  recordPickupAddressCheck,
  withPickupAddressCheckTarget,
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

/** Keep the store lock short when a marketplace is slow. A later check may try again. */
const pickupRetry = { timeoutMilliseconds: 3_000, retries: 0 };
const pickupShopeeConfig = { ...shopeeApiConfig, retry: pickupRetry };
const pickupMercadoLivreConfig = { ...mercadoLivreApiConfig, retry: pickupRetry };

function callsFor(credentials: StoreCredentials): PickupAddressCalls {
  return {
    readShopeeAddresses: async () => readShopeeShopAddresses(pickupShopeeConfig, credentials),
    makeShopeePickupAndReturn: async (addressId) =>
      setShopeePickupAndReturnAddress(pickupShopeeConfig, credentials, addressId),
    readMercadoLivreAddresses: async () =>
      readMercadoLivreAccountAddresses(pickupMercadoLivreConfig, credentials),
  };
}

async function checkTarget(
  transaction: Transaction,
  target: PickupAddressCheckTarget,
): Promise<StorePickupAddressResult | null> {
  if (target.suppliers.length === 0) {
    await clearPickupAddressCheck(transaction, target.id);
    return null;
  }
  const verdict = await judgeStorePickupAddress(
    target,
    callsFor({
      externalShopId: target.externalShopId,
      accessToken: tokenCipher.decrypt(target.accessTokenEnc),
    }),
  );
  const result = await recordPickupAddressCheck(transaction, {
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
  tenantId: string,
): Promise<void> {
  try {
    await withDeadline(
      withPickupAddressCheckTarget(
        database,
        storeConnectionId,
        tenantId,
        async (transaction, target) =>
          checksPickupAddress(target.marketplace) ? await checkTarget(transaction, target) : null,
      ),
      CHECK_DEADLINE_MILLISECONDS,
      "Endereço de coleta",
    );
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
  const checked = await withPickupAddressCheckTarget(
    database,
    storeConnectionId,
    tenantId,
    async (transaction, target) => {
      if (!checksPickupAddress(target.marketplace)) return null;
      const last = target.lastCheck;
      const supplierId = target.suppliers.length === 1 ? target.suppliers[0]?.id : null;
      if (
        last !== null &&
        target.suppliers.length > 0 &&
        last.supplierId === supplierId &&
        Date.now() - last.checkedAt.getTime() < RECHECK_INTERVAL_MILLISECONDS
      ) {
        return { result: last.result };
      }
      return { result: await checkTarget(transaction, target) };
    },
  );
  if (checked === null) {
    throw notFoundError("Esta loja está desconectada. Vá em Lojas e toque em Reconectar.");
  }
  if (checked.result === null) {
    throw notFoundError("Esta loja ainda não tem fornecedor. Escolha um fornecedor para ela.");
  }
  return checked.result;
}
