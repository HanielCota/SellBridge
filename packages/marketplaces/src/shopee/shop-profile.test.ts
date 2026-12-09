import { describe, expect, it, vi } from "vitest";
import { updateShopeeShopProfile } from "./shopee-connector.ts";
import type { FetchLike } from "../http.ts";

const shop = { externalShopId: "8210", accessToken: "test-shop-token" };
const initial = { shop_name: "Loja anterior", shop_logo: "", description: "Descrição anterior" };
const logoUrl = "https://cf.shopee.com.br/file/test-logo";

function response(value: object) {
  return Response.json({ error: "", message: "", response: value, request_id: "test" });
}

describe("Shopee shop profile updates", () => {
  it("uploads logo bytes through Shopee and uses the returned URL in the signed profile update", async () => {
    const fetchImplementation = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(response(initial))
      .mockResolvedValueOnce(response({ image_info: { image_url_list: [{ image_url: logoUrl }] } }))
      .mockResolvedValueOnce(response({ ...initial, shop_name: "Loja atualizada" }));
    await expect(
      updateShopeeShopProfile(
        { partnerId: "501", partnerKey: "test-key", fetchImplementation },
        shop,
        {
          name: "Loja atualizada",
          description: "Descrição nova",
          logo: { mime: "image/png", base64: "YWJj" },
        },
      ),
    ).resolves.toBe("Loja atualizada");
    const calls = fetchImplementation.mock.calls;
    expect(calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/api/v2/shop/get_profile",
      "/api/v2/media_space/upload_image",
      "/api/v2/shop/update_profile",
    ]);
    expect(calls[1]?.[1]?.body).toBeInstanceOf(FormData);
    const post = new URL(String(calls[2]?.[0]));
    expect(post.searchParams.get("shop_id")).toBe(shop.externalShopId);
    expect(post.searchParams.get("sign")).toBeTruthy();
    const body = calls[2]?.[1]?.body;
    if (typeof body !== "string") throw new Error("Expected a JSON request");
    expect(JSON.parse(body)).toEqual({
      shop_name: "Loja atualizada",
      description: "Descrição nova",
      shop_logo: logoUrl,
    });
  });

  it("avoids sending a name or description that the shop already has", async () => {
    const fetchImplementation = vi.fn<FetchLike>().mockResolvedValueOnce(response(initial));
    await expect(
      updateShopeeShopProfile(
        { partnerId: "501", partnerKey: "test-key", fetchImplementation },
        shop,
        {
          name: initial.shop_name,
          description: initial.description,
        },
      ),
    ).resolves.toBe(initial.shop_name);
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });
});
