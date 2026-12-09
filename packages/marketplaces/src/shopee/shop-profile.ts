import { z } from "zod";
import type { StoreSetupProfile } from "@sellbridge/shared/developer-api";
import type { StoreCredentials } from "../types.ts";
import { marketplaceError } from "../errors.ts";
import { requestPublic, requestShop, type ShopeeContext } from "./client.ts";

const logoResponse = z.object({
  image_info: z.object({
    image_url_list: z
      .array(z.object({ image_url: z.url().refine((url) => url.startsWith("https://")) }))
      .min(1),
  }),
});

const profileResponse = z.object({
  shop_name: z.string(),
  shop_logo: z.string(),
  description: z.string(),
});
type Profile = z.infer<typeof profileResponse>;

async function uploadLogo(context: ShopeeContext, logo: NonNullable<StoreSetupProfile["logo"]>) {
  const form = new FormData();
  const extension = logo.mime === "image/png" ? "png" : "jpg";
  const bytes = Uint8Array.from(Buffer.from(logo.base64, "base64"));
  form.set("image", new Blob([bytes], { type: logo.mime }), `logo.${extension}`);
  form.set("scene", "normal");
  const result = await requestPublic(context, {
    path: "/api/v2/media_space/upload_image",
    payload: "response",
    schema: logoResponse,
    form,
  });
  const url = result.image_info.image_url_list[0]?.image_url;
  if (!url) {
    throw marketplaceError("A Shopee não devolveu o endereço do logo.", { retryable: true });
  }
  return url;
}

export async function updateShopProfile(
  context: ShopeeContext,
  store: StoreCredentials,
  profile: StoreSetupProfile,
) {
  const auth = { shopId: store.externalShopId, accessToken: store.accessToken };
  const read = () =>
    requestShop(context, {
      ...auth,
      method: "GET",
      path: "/api/v2/shop/get_profile",
      payload: "response",
      schema: profileResponse,
    });
  const before = await read();
  const desired: Partial<Profile> = {
    ...(profile.name === undefined || profile.name === before.shop_name
      ? {}
      : { shop_name: profile.name }),
    ...(profile.description === undefined || profile.description === before.description
      ? {}
      : { description: profile.description }),
    ...(profile.logo === undefined ? {} : { shop_logo: await uploadLogo(context, profile.logo) }),
  };
  if (Object.keys(desired).length === 0) {
    return before.shop_name;
  }
  try {
    await requestShop(context, {
      ...auth,
      method: "POST",
      path: "/api/v2/shop/update_profile",
      payload: "response",
      schema: z.object({}),
      json: desired,
      setsFinalValue: true,
    });
  } catch (error) {
    const actual = await read().catch(() => null);
    if (
      actual === null ||
      (["shop_name", "shop_logo", "description"] as const).some(
        (field) => desired[field] !== undefined && actual[field] !== desired[field],
      )
    ) {
      throw error;
    }
    return actual.shop_name;
  }
  return desired.shop_name ?? before.shop_name;
}
