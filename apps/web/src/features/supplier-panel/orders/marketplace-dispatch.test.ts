import { describe, expect, it } from "vitest";
import {
  dispatchesFromMarketplace,
  marketplaceDispatchFields,
  trackingNotReadyMessage,
  trackingReadFailedMessage,
} from "./marketplace-dispatch";

describe("dispatchesFromMarketplace", () => {
  const parcel = { marketplace: "shopee", splitOrder: false, manualSale: false };

  it("ships Shopee and Mercado Livre parcels on the marketplace label", () => {
    expect(dispatchesFromMarketplace(parcel)).toBe(true);
    expect(dispatchesFromMarketplace({ ...parcel, marketplace: "mercado_livre" })).toBe(true);
  });

  it("keeps the typed code for a split order and for TikTok Shop", () => {
    expect(dispatchesFromMarketplace({ ...parcel, splitOrder: true })).toBe(false);
    expect(dispatchesFromMarketplace({ ...parcel, marketplace: "tiktok_shop" })).toBe(false);
  });

  it("keeps the typed code for a sale typed in by hand", () => {
    expect(dispatchesFromMarketplace({ ...parcel, manualSale: true })).toBe(false);
  });
});

describe("marketplaceDispatchFields", () => {
  it("uses the code the label left on the parcel before asking the marketplace", () => {
    const parcel = { marketplace: "shopee", carrier: null, trackingCode: "BR2512345678Q" };

    const fields = marketplaceDispatchFields(parcel, "BR9999999999Z");

    expect(fields).toEqual({ carrier: "Envio da Shopee", trackingCode: "BR2512345678Q" });
  });

  it("takes the marketplace's code and keeps a carrier already known", () => {
    const parcel = { marketplace: "mercado_livre", carrier: "Mercado Envios", trackingCode: " " };

    const fields = marketplaceDispatchFields(parcel, "45123456789");

    expect(fields).toEqual({ carrier: "Mercado Envios", trackingCode: "45123456789" });
  });

  it("has nothing to ship with while no code exists anywhere", () => {
    const parcel = { marketplace: "shopee", carrier: null, trackingCode: null };

    expect(marketplaceDispatchFields(parcel, null)).toBeNull();
    expect(marketplaceDispatchFields(parcel, "  ")).toBeNull();
  });
});

describe("trackingNotReadyMessage", () => {
  it("says which marketplace has no code yet and what to do", () => {
    const message = trackingNotReadyMessage("shopee");

    expect(message).toContain("A Shopee ainda não liberou o código de rastreio");
    expect(message).toContain("Imprima a etiqueta do marketplace");
    expect(message).toContain("digite o código que está nela");
  });
});

describe("trackingReadFailedMessage", () => {
  it("keeps the reason and offers typing the code from the label", () => {
    expect(trackingReadFailedMessage("A Shopee não respondeu")).toBe(
      "A Shopee não respondeu. Se você já tem a etiqueta, digite o código que está nela.",
    );
  });
});
