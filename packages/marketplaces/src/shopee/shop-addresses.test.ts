import { describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../http.ts";
import type { ShopeeContext } from "./client.ts";
import { makePickupAndReturnAddress, readShopAddresses } from "./shop-addresses.ts";

const shop = { externalShopId: "8210", accessToken: "test-shop-token" };

function contextWith(fetchImplementation: FetchLike): ShopeeContext {
  return {
    config: { partnerId: "501", partnerKey: "test-key", retry: { retries: 0 } },
    fetchImplementation,
    now: () => new Date("2026-12-09T12:00:00Z"),
    sleep: async () => {},
  };
}

function addressList(entries: { id: number; flags: string[]; address?: string }[]): Response {
  return Response.json({
    error: "",
    message: "",
    request_id: "test",
    response: {
      show_pickup_address: false,
      address_list: entries.map((entry) => ({
        address_id: entry.id,
        region: "BR",
        state: "SP",
        city: "São Paulo",
        district: "Centro",
        town: "",
        address: entry.address ?? `Rua das Flores, ${entry.id}`,
        zipcode: "01001000",
        address_type: entry.flags,
      })),
    },
  });
}

const accepted = () => Response.json({ error: "", message: "", request_id: "test" });

function sentBody(fetchImplementation: ReturnType<typeof vi.fn<FetchLike>>, call: number) {
  const body = fetchImplementation.mock.calls[call]?.[1]?.body;
  if (typeof body !== "string") {
    throw new Error("Expected a JSON request");
  }
  return JSON.parse(body) as unknown;
}

describe("readShopAddresses", () => {
  it("reads both spellings of the pickup flag as the pickup role", async () => {
    const fetchImplementation = vi.fn<FetchLike>().mockResolvedValueOnce(
      addressList([
        { id: 1, flags: ["DEFAULT_ADDRESS", "PICK_UP_ADDRESS"] },
        { id: 2, flags: ["PICKUP_ADDRESS", "RETURN_ADDRESS"] },
      ]),
    );

    const addresses = await readShopAddresses(contextWith(fetchImplementation), shop);

    expect(addresses.map((address) => address.roles)).toEqual([
      ["default", "pickup"],
      ["pickup", "return"],
    ]);
  });
});

describe("makePickupAndReturnAddress", () => {
  const selected = {
    addressId: 2,
    state: "SP",
    city: "São Paulo",
    district: "Centro",
    address: "Rua das Flores, 2",
    zipcode: "01001000",
    roles: [],
  };

  it("does not change a location edited under the same id after selection", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        addressList([{ id: 2, flags: [], address: "Rua das Flores, 2 - Sala 5" }]),
      );
    await expect(
      makePickupAndReturnAddress(contextWith(fetchImplementation), shop, selected),
    ).resolves.toBe("address_changed");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it("does not confirm pickup at an address edited during the update", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(addressList([{ id: 2, flags: [] }]))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        addressList([
          { id: 2, flags: ["PICK_UP_ADDRESS", "RETURN_ADDRESS"], address: "Rua das Flores, 7" },
        ]),
      );
    await expect(
      makePickupAndReturnAddress(contextWith(fetchImplementation), shop, selected),
    ).resolves.toBe("address_changed");
    expect(fetchImplementation).toHaveBeenCalledTimes(3);
  });

  it("keeps the address's own roles and adds pickup and return", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        addressList([
          { id: 1, flags: ["PICK_UP_ADDRESS", "RETURN_ADDRESS"] },
          { id: 2, flags: ["DEFAULT_ADDRESS"] },
        ]),
      )
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(
        addressList([
          { id: 1, flags: [] },
          { id: 2, flags: ["DEFAULT_ADDRESS", "PICK_UP_ADDRESS", "RETURN_ADDRESS"] },
        ]),
      );

    const result = await makePickupAndReturnAddress(
      contextWith(fetchImplementation),
      shop,
      selected,
    );

    expect(result).toBe("changed");
    expect(new URL(String(fetchImplementation.mock.calls[1]?.[0])).pathname).toBe(
      "/api/v2/logistics/set_address_config",
    );
    expect(sentBody(fetchImplementation, 1)).toEqual({
      address_type_config: {
        address_id: 2,
        address_type: ["DEFAULT_ADDRESS", "PICKUP_ADDRESS", "RETURN_ADDRESS"],
      },
    });
  });

  it("changes nothing when the address already is the pickup and return address", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        addressList([{ id: 2, flags: ["PICK_UP_ADDRESS", "RETURN_ADDRESS"] }]),
      );

    const result = await makePickupAndReturnAddress(
      contextWith(fetchImplementation),
      shop,
      selected,
    );

    expect(result).toBe("already");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it("fails when Shopee's list does not show the change afterwards", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(addressList([{ id: 2, flags: [] }]))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(addressList([{ id: 2, flags: ["PICK_UP_ADDRESS"] }]));

    const change = makePickupAndReturnAddress(contextWith(fetchImplementation), shop, selected);

    await expect(change).rejects.toThrow("não confirmou");
  });

  it("refuses an address the shop no longer has", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(addressList([{ id: 1, flags: [] }]));

    const change = makePickupAndReturnAddress(contextWith(fetchImplementation), shop, selected);

    await expect(change).rejects.toThrow("não está mais na sua loja");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });
});
