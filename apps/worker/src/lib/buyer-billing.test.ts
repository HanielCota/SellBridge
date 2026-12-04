import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { describe, expect, it, vi } from "vitest";
import { createSupplierBuyerBillingReader } from "./buyer-billing.ts";

const cipher = createTokenCipher(Buffer.alloc(32, 5).toString("base64"));
const ORDER_SERIAL = "261126E81SYYKE";

function shopeeOrderDetail(order: Record<string, unknown>) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          request_id: "req-1",
          error: "",
          response: { order_list: [{ order_sn: ORDER_SERIAL, ...order }] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  );
}

function readerWith(shopeeFetch: typeof fetch) {
  return createSupplierBuyerBillingReader({
    cipher,
    mercadoLivreConfig: { clientId: "ml-client", clientSecret: "ml-secret" },
    shopeeConfig: {
      partnerId: "2001887",
      partnerKey: "shpk-test-partner-key",
      fetchImplementation: shopeeFetch,
    },
  });
}

function work(marketplace: string, accessTokenEnc: string | null = cipher.encrypt("token")) {
  return {
    externalOrderId: ORDER_SERIAL,
    store: { marketplace, externalShopId: "727720655", accessTokenEnc },
  };
}

describe("createSupplierBuyerBillingReader", () => {
  it("reads the buyer's CPF from a Shopee order", async () => {
    const shopeeFetch = shopeeOrderDetail({
      buyer_cpf_id: "123.456.789-09",
      recipient_address: { name: "Maria Silva" },
    });
    const read = readerWith(shopeeFetch);

    const billing = await read(work("shopee"));

    expect(billing).toEqual({
      documentType: "CPF",
      document: "12345678909",
      name: "Maria Silva",
      stateRegistration: null,
    });
  });

  it("reads nothing for a marketplace with no buyer document reader", async () => {
    const shopeeFetch = shopeeOrderDetail({ buyer_cpf_id: "123.456.789-09" });
    const read = readerWith(shopeeFetch);

    const billing = await read(work("tiktok_shop"));

    expect(billing).toBeNull();
    expect(shopeeFetch).not.toHaveBeenCalled();
  });

  it("reads nothing when the store has no access token", async () => {
    const shopeeFetch = shopeeOrderDetail({ buyer_cpf_id: "123.456.789-09" });
    const read = readerWith(shopeeFetch);

    const billing = await read(work("shopee", null));

    expect(billing).toBeNull();
    expect(shopeeFetch).not.toHaveBeenCalled();
  });
});
