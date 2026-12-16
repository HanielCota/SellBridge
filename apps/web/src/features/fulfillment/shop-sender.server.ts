import {
  type PickupAndReturnResult,
  readShopeeShopAddresses,
  setShopeePickupAndReturnAddress,
  type ShopeeShopAddress,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { shopeeApiConfig } from "@/lib/server/marketplaces";
import { shopSenderPlan } from "./shop-sender-address";
import type { SupplierAddress } from "./shopee-pickup";

/** One shop's Shopee address book for one label request: read once, each address flagged once. */
export interface ShopAddressBook {
  /** The shop on Shopee, for logs: an id, never an address. */
  readonly externalShopId: string;
  readonly read: () => Promise<ShopeeShopAddress[]>;
  readonly flag: (address: ShopeeShopAddress) => Promise<PickupAndReturnResult>;
}

export function shopAddressBook(store: StoreCredentials): ShopAddressBook {
  let addresses: Promise<ShopeeShopAddress[]> | undefined;
  const flagged = new Map<number, Promise<PickupAndReturnResult>>();
  return {
    externalShopId: store.externalShopId,
    read: async () => {
      addresses ??= readShopeeShopAddresses(shopeeApiConfig, store);
      return await addresses;
    },
    flag: async (address) => {
      const started =
        flagged.get(address.addressId) ??
        setShopeePickupAndReturnAddress(shopeeApiConfig, store, address);
      flagged.set(address.addressId, started);
      return await started;
    },
  };
}

/** Why a Shopee label cannot be made yet: the supplier's address is not in the shop, or twice. */
export type ShopSenderRefusal = "missing" | "ambiguous";

/**
 * Makes the supplier's current address the shop's pickup and return address when the shop has it,
 * so labels of shops that still flag an older address keep coming out with the right sender.
 * Returns null when the label may go on.
 *
 * @throws {AppError} EXTERNAL_PROVIDER when Shopee cannot be read or refuses to flag the address.
 */
export async function prepareShopSender(
  book: ShopAddressBook,
  supplier: SupplierAddress,
): Promise<ShopSenderRefusal | null> {
  const plan = shopSenderPlan(await book.read(), supplier);
  if (plan.kind === "current") {
    return null;
  }
  const shop = { externalShopId: book.externalShopId };
  if (plan.kind !== "flag") {
    logger.info("fulfillment.shop_sender_refused", { ...shop, reason: plan.kind });
    return plan.kind;
  }
  const result = await book.flag(plan.address);
  if (result === "address_changed") {
    logger.info("fulfillment.shop_sender_refused", { ...shop, reason: "address_changed" });
    return "missing";
  }
  logger.info("fulfillment.shop_sender_flagged", {
    ...shop,
    addressId: plan.address.addressId,
    result,
  });
  return null;
}
