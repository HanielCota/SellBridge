import { z } from "zod";
import type { StoreCredentials } from "../types.ts";
import { marketplaceError } from "../errors.ts";
import { requestShop, type ShopeeContext } from "./client.ts";

/**
 * The shop's addresses and which of them the carrier picks up at and returns to, as the
 * v2.logistics.get_address_list and v2.logistics.set_address_config pages show them (read on
 * 2026-12-09). An app can only flag an address the seller already registered: no call creates one.
 */

export type ShopAddressRole = "default" | "pickup" | "return" | "inbound_pickup";

export interface ShopeeShopAddress {
  readonly addressId: number;
  readonly roles: readonly ShopAddressRole[];
  readonly address: string;
  readonly district: string;
  readonly city: string;
  readonly state: string;
  readonly zipcode: string;
}

/** The list's sample writes "PICK_UP_ADDRESS" while the setter takes "PICKUP_ADDRESS": both read. */
const ROLE_OF_FLAG: Readonly<Record<string, ShopAddressRole>> = {
  DEFAULT_ADDRESS: "default",
  PICK_UP_ADDRESS: "pickup",
  PICKUP_ADDRESS: "pickup",
  RETURN_ADDRESS: "return",
  INBOUND_PICKUP_ADDRESS: "inbound_pickup",
};

const FLAG_OF_ROLE: Readonly<Record<ShopAddressRole, string>> = {
  default: "DEFAULT_ADDRESS",
  pickup: "PICKUP_ADDRESS",
  return: "RETURN_ADDRESS",
  inbound_pickup: "INBOUND_PICKUP_ADDRESS",
};

const addressListSchema = z.object({
  address_list: z
    .array(
      z.object({
        address_id: z.number().int(),
        address: z.string().nullish(),
        district: z.string().nullish(),
        town: z.string().nullish(),
        city: z.string().nullish(),
        state: z.string().nullish(),
        zipcode: z.string().nullish(),
        address_type: z.array(z.string()).nullish(),
      }),
    )
    .nullish(),
});

type RawAddress = NonNullable<z.output<typeof addressListSchema>["address_list"]>[number];

function rolesOf(flags: readonly string[]): ShopAddressRole[] {
  const roles = flags.flatMap((flag) => {
    const role = ROLE_OF_FLAG[flag.trim().toUpperCase()];
    return role === undefined ? [] : [role];
  });
  return [...new Set(roles)];
}

function toShopAddress(raw: RawAddress): ShopeeShopAddress {
  return {
    addressId: raw.address_id,
    roles: rolesOf(raw.address_type ?? []),
    address: raw.address?.trim() ?? "",
    district: (raw.district ?? raw.town ?? "").trim(),
    city: raw.city?.trim() ?? "",
    state: raw.state?.trim() ?? "",
    zipcode: raw.zipcode?.trim() ?? "",
  };
}

function authOf(store: StoreCredentials) {
  return { shopId: store.externalShopId, accessToken: store.accessToken };
}

export async function readShopAddresses(
  context: ShopeeContext,
  store: StoreCredentials,
): Promise<ShopeeShopAddress[]> {
  const response = await requestShop(context, {
    ...authOf(store),
    method: "GET",
    path: "/api/v2/logistics/get_address_list",
    payload: "response",
    schema: addressListSchema,
  });
  return (response.address_list ?? []).map(toShopAddress);
}

function servesPickupAndReturn(address: ShopeeShopAddress): boolean {
  return address.roles.includes("pickup") && address.roles.includes("return");
}

export type PickupAndReturnResult = "changed" | "already" | "address_changed";

/** A seller can edit the location without changing its ID. Roles can change independently. */
function sameLocation(current: ShopeeShopAddress, selected: ShopeeShopAddress): boolean {
  return (
    current.address === selected.address &&
    current.zipcode === selected.zipcode &&
    current.district === selected.district &&
    current.city === selected.city &&
    current.state === selected.state
  );
}

/**
 * Makes one of the shop's addresses the one the carrier picks up at and returns to. The roles the
 * address already has stay (the setter takes the address's whole list), and the list is read
 * again afterwards: only Shopee's own answer says the change took.
 */
export async function makePickupAndReturnAddress(
  context: ShopeeContext,
  store: StoreCredentials,
  selected: ShopeeShopAddress,
): Promise<PickupAndReturnResult> {
  const { addressId } = selected;
  const before = await readShopAddresses(context, store);
  const target = before.find((address) => address.addressId === addressId);
  if (target === undefined) {
    throw marketplaceError(
      "Esse endereço não está mais na sua loja da Shopee. Confira os endereços na Central do Vendedor.",
      { retryable: false },
    );
  }
  if (!sameLocation(target, selected)) return "address_changed";
  if (servesPickupAndReturn(target)) {
    return "already";
  }
  const roles = new Set<ShopAddressRole>([...target.roles, "pickup", "return"]);
  await requestShop(context, {
    ...authOf(store),
    method: "POST",
    path: "/api/v2/logistics/set_address_config",
    // The setter answers with the envelope only, no `response` object.
    payload: "top",
    schema: z.unknown(),
    json: {
      address_type_config: {
        address_id: addressId,
        address_type: [...roles].map((role) => FLAG_OF_ROLE[role]),
      },
    },
    setsFinalValue: true,
  });
  const after = await readShopAddresses(context, store);
  const changed = after.find((address) => address.addressId === addressId);
  if (changed !== undefined && !sameLocation(changed, selected)) return "address_changed";
  if (changed === undefined || !servesPickupAndReturn(changed)) {
    throw marketplaceError(
      "A Shopee não confirmou a troca do endereço de coleta e devolução. Tente de novo em alguns minutos.",
      { retryable: true },
    );
  }
  return "changed";
}
