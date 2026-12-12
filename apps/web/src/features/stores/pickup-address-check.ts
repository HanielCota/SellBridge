import type { PickupAddressSupplier } from "@sellbridge/database/repositories";
import {
  isRetryableError,
  type PickupAndReturnResult,
  type ShopeeShopAddress,
} from "@sellbridge/marketplaces";
import type { AccountAddress } from "@sellbridge/shared/buyer-address";
import { logger } from "@sellbridge/shared/logger";
import {
  judgeSellingAddress,
  type StorePickupAddressResult,
} from "@sellbridge/shared/store-pickup-address";

/** The marketplace calls the check makes, so a test can answer them. */
export interface PickupAddressCalls {
  readShopeeAddresses: () => Promise<ShopeeShopAddress[]>;
  makeShopeePickupAndReturn: (selected: ShopeeShopAddress) => Promise<PickupAndReturnResult>;
  readMercadoLivreAddresses: () => Promise<AccountAddress[]>;
}

export interface PickupAddressVerdict {
  readonly result: StorePickupAddressResult;
  /** The one supplier the verdict is about; null with several or none. */
  readonly supplierId: string | null;
  /** Whether SellBridge changed the marketplace's pickup and return address now. */
  readonly applied: boolean;
}

/** Marketplaces whose pickup address we check; the others keep no verdict. */
const CHECKED_MARKETPLACES = new Set(["shopee", "mercado_livre"]);

export function checksPickupAddress(marketplace: string): boolean {
  return CHECKED_MARKETPLACES.has(marketplace);
}

function servesPickupAndReturn(address: ShopeeShopAddress): boolean {
  return address.roles.includes("pickup") && address.roles.includes("return");
}

function normalizedAddressText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizedStreet(street: string): string {
  return normalizedAddressText(street)
    .replace(/^av /, "avenida ")
    .replace(/^r /, "rua ")
    .replace(/^rod /, "rodovia ");
}

/** Only select an address whose street, number, CEP and complement can all be confirmed. */
function matchesSupplierAddress(
  place: ShopeeShopAddress,
  supplier: NonNullable<PickupAddressSupplier["address"]>,
): boolean {
  const [street, numberAndComplement, ...rest] = place.address.split(",");
  const [number, ...inlineComplement] = (numberAndComplement ?? "").split(/\s+-\s+/);
  const zip = supplier.cep.replace(/\D/g, "");
  const expectedNumber = normalizedAddressText(supplier.number);
  return (
    zip.length === 8 &&
    zip === place.zipcode.replace(/\D/g, "") &&
    street !== undefined &&
    normalizedStreet(street) === normalizedStreet(supplier.street) &&
    expectedNumber !== "" &&
    normalizedAddressText(number ?? "") === expectedNumber &&
    normalizedAddressText([...inlineComplement, ...rest].join(" ")) ===
      normalizedAddressText(supplier.complement)
  );
}

async function shopeeVerdict(
  supplier: PickupAddressSupplier & { address: NonNullable<PickupAddressSupplier["address"]> },
  calls: PickupAddressCalls,
): Promise<PickupAddressVerdict> {
  const addresses = await calls.readShopeeAddresses();
  const matches = addresses.filter((address) => matchesSupplierAddress(address, supplier.address));
  const [found] = matches;
  if (found === undefined) {
    return { result: "missing", supplierId: supplier.id, applied: false };
  }
  if (matches.some(servesPickupAndReturn)) {
    return { result: "ready", supplierId: supplier.id, applied: false };
  }
  if (matches.length > 1) {
    return { result: "not_marked", supplierId: supplier.id, applied: false };
  }
  try {
    const result = await calls.makeShopeePickupAndReturn(found);
    if (result === "address_changed") {
      return { result: "missing", supplierId: supplier.id, applied: false };
    }
    return { result: "ready", supplierId: supplier.id, applied: result === "changed" };
  } catch (error) {
    if (isRetryableError(error)) {
      throw error;
    }
    logger.warn("store.pickup_address_not_marked", { error });
    return { result: "not_marked", supplierId: supplier.id, applied: false };
  }
}

async function marketplaceVerdict(
  marketplace: string,
  supplier: PickupAddressSupplier & { address: NonNullable<PickupAddressSupplier["address"]> },
  calls: PickupAddressCalls,
): Promise<PickupAddressVerdict> {
  if (marketplace === "shopee") {
    return shopeeVerdict(supplier, calls);
  }
  const addresses = await calls.readMercadoLivreAddresses();
  const result = judgeSellingAddress(addresses, {
    supplierId: supplier.id,
    zipCode: supplier.address.cep,
    street: supplier.address.street,
    number: supplier.address.number,
  });
  return { result, supplierId: supplier.id, applied: false };
}

/**
 * The pickup rule of 2026-12-09 for one store: with one supplier, its address becomes the store's
 * pickup and return address (Shopee) or is checked to be (Mercado Livre). Several suppliers cannot
 * share one pickup address, so nothing changes then. A marketplace that does not answer gives
 * "unavailable"; the reseller's own addresses are never edited nor removed.
 */
export async function judgeStorePickupAddress(
  store: { marketplace: string; suppliers: readonly PickupAddressSupplier[] },
  calls: PickupAddressCalls,
): Promise<PickupAddressVerdict> {
  const [only] = store.suppliers;
  if (only === undefined) {
    throw new Error("A store without suppliers has no pickup address to check");
  }
  if (store.suppliers.length > 1) {
    return { result: "several_suppliers", supplierId: null, applied: false };
  }
  const { address } = only;
  if (address === null) {
    return { result: "no_supplier_address", supplierId: only.id, applied: false };
  }
  try {
    return await marketplaceVerdict(store.marketplace, { ...only, address }, calls);
  } catch (error) {
    logger.warn("store.pickup_address_check_failed", { marketplace: store.marketplace, error });
    return { result: "unavailable", supplierId: only.id, applied: false };
  }
}
