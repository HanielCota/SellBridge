import type { Transaction } from "@sellbridge/database";
import {
  clearPickupAddressCheck,
  findSupplierPickupAddress,
  listPickupAddressStoresOfSupplier,
  notifyPickupAddressNeeded,
  type PickupAddressCheckTarget,
  pickupAddressNeedsAction,
  type PickupAddressLastCheck,
  type PickupSupplierAddress,
  recordPickupAddressCheck,
  withPickupAddressCheckTarget,
} from "@sellbridge/database/repositories";
import {
  readMercadoLivreAccountAddresses,
  readShopeeShopAddresses,
  setShopeePickupAndReturnAddress,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { DeadlineExceededError, withDeadline } from "@sellbridge/shared/deadline";
import { notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { StorePickupAddressResult } from "@sellbridge/shared/store-pickup-address";
import type { AddressPart } from "@/features/fulfillment/shop-sender-address";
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
    makeShopeePickupAndReturn: async (selected) =>
      setShopeePickupAndReturnAddress(pickupShopeeConfig, credentials, selected),
    readMercadoLivreAddresses: async () =>
      readMercadoLivreAccountAddresses(pickupMercadoLivreConfig, credentials),
  };
}

/** A store's verdict and, when read just now, what is off in its almost right address. */
export interface PickupAddressAnswer {
  readonly result: StorePickupAddressResult;
  /** Null when the store was not read again: the verdict is the last one saved. */
  readonly differences: readonly AddressPart[] | null;
}

async function checkTarget(
  transaction: Transaction,
  target: PickupAddressCheckTarget,
): Promise<PickupAddressAnswer | null> {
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
  const { differences = [], ...record } = verdict;
  const result = await recordPickupAddressCheck(transaction, {
    storeConnectionId: target.id,
    ...record,
    now: new Date(),
  });
  logger.info("store.pickup_address_checked", {
    storeConnectionId: target.id,
    result,
    applied: verdict.applied,
    differences,
  });
  return { result, differences };
}

/**
 * After a store's suppliers change, the store connects or a label stops at its address: makes its supplier's address the pickup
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
): Promise<PickupAddressAnswer> {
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
        return { answer: { result: last.result, differences: null } };
      }
      return { answer: await checkTarget(transaction, target) };
    },
  );
  if (checked === null) {
    throw notFoundError("Esta loja está desconectada. Vá em Lojas e toque em Reconectar.");
  }
  if (checked.answer === null) {
    throw notFoundError("Esta loja ainda não tem fornecedor. Escolha um fornecedor para ela.");
  }
  return checked.answer;
}

/** Stores checked at once after a supplier moves, so a big supplier never floods the marketplace. */
const STORES_PER_ROUND = 5;

/** The fields a person types into the marketplace: any change there is a move. */
function addressMoved(before: PickupSupplierAddress | null, after: PickupSupplierAddress): boolean {
  if (before === null) {
    return true;
  }
  const fields = ["cep", "street", "number", "complement"] as const;
  return fields.some(
    (field) => before[field].trim().toLowerCase() !== after[field].trim().toLowerCase(),
  );
}

/**
 * A reseller already asked to register the address is not asked again while the supplier keeps
 * it: an admin saving the supplier for another reason must not repeat the notice.
 */
function shouldTellReseller(supplierMoved: boolean, lastCheck: PickupAddressLastCheck | null) {
  if (supplierMoved) {
    return true;
  }
  if (pickupAddressNeedsAction(lastCheck?.result ?? null)) {
    return false;
  }
  return true;
}

/**
 * One store of the supplier: its current address becomes the pickup and return address where
 * the shop has it; otherwise the store card asks for it and the reseller is told.
 */
async function recheckStoreOfSupplier(
  store: { id: string; tenantId: string },
  supplierMoved: boolean,
) {
  await withPickupAddressCheckTarget(
    database,
    store.id,
    store.tenantId,
    async (transaction, target) => {
      const [supplier] = target.suppliers;
      if (checksPickupAddress(target.marketplace) && supplier !== undefined) {
        const tellReseller = shouldTellReseller(supplierMoved, target.lastCheck);
        const answer = await checkTarget(transaction, target);
        const needsAction = pickupAddressNeedsAction(answer?.result ?? null);
        if (target.suppliers.length === 1 && needsAction && tellReseller) {
          await notifyPickupAddressNeeded(transaction, {
            target,
            supplierName: supplier.name,
            now: new Date(),
          });
        }
      }
    },
  );
}

async function recheckStoresInRounds(
  stores: readonly { id: string; tenantId: string }[],
  supplierMoved: boolean,
) {
  for (let start = 0; start < stores.length; start += STORES_PER_ROUND) {
    const round = stores.slice(start, start + STORES_PER_ROUND);
    // Rounds wait on each other on purpose: each store's check holds its row lock.
    const outcomes = await Promise.allSettled(
      round.map(async (store) => await recheckStoreOfSupplier(store, supplierMoved)),
    );
    for (const [index, outcome] of outcomes.entries()) {
      if (outcome.status === "rejected") {
        logger.warn("store.pickup_address_recheck_failed", {
          storeConnectionId: round[index]?.id,
          error: outcome.reason,
        });
      }
    }
  }
}

async function recheckStoresOfSupplier(supplierId: string, moved: boolean) {
  const stores = await listPickupAddressStoresOfSupplier(database, supplierId);
  logger.info("store.pickup_address_supplier_moved", { supplierId, stores: stores.length, moved });
  await withDeadline(
    recheckStoresInRounds(stores, moved),
    CHECK_DEADLINE_MILLISECONDS,
    "Endereço de coleta",
  );
}

/** The supplier's address before a save, to tell afterwards whether it moved. */
export async function supplierAddressBeforeSave(
  supplierId: string,
): Promise<PickupSupplierAddress | null> {
  return await findSupplierPickupAddress(database, supplierId);
}

/**
 * After a supplier saves its company data: when the address moved, every connected store that
 * sells it is checked again (meeting of 2026-12-14). With `alsoWhenUnchanged` (the admin form),
 * the stores are checked even on the same address, so suppliers that moved before this check
 * existed reach their stores too. The save waits a few seconds at most; the
 * rest finishes on its own, and labels check the address again before they go out. Never stops
 * the save: a failure is logged.
 */
export async function recheckStoresAfterSupplierSave(
  supplierId: string,
  before: PickupSupplierAddress | null,
  options: { alsoWhenUnchanged: boolean },
): Promise<void> {
  try {
    const after = await findSupplierPickupAddress(database, supplierId);
    if (after === null) {
      return;
    }
    const moved = addressMoved(before, after);
    if (moved || options.alsoWhenUnchanged) {
      await recheckStoresOfSupplier(supplierId, moved);
    }
  } catch (error) {
    if (error instanceof DeadlineExceededError) {
      logger.info("store.pickup_address_supplier_moved_continues", { supplierId });
      return;
    }
    logger.warn("store.pickup_address_supplier_moved_failed", { supplierId, error });
  }
}
