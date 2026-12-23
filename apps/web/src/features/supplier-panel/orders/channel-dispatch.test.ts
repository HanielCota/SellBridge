import { shipmentUpdateSchema } from "@sellbridge/shared/schemas";
import { describe, expect, it } from "vitest";
import { channelCodeLookup, channelDispatch } from "./channel-dispatch";

const parcel = {
  marketplace: "mercado_livre",
  carrier: null,
  trackingCode: null,
  dispatched: false,
  labelFromChannel: true,
  lookup: null,
};

describe("channelCodeLookup", () => {
  it("keeps the code already read when a later read fails", () => {
    const lookup = channelCodeLookup("shopee", { code: "BR001", failure: "Sem conexão." });

    expect(lookup).toEqual({ kind: "found", trackingCode: "BR001" });
  });

  it("is searching until the first answer", () => {
    expect(channelCodeLookup("shopee", { code: undefined, failure: null })).toEqual({
      kind: "searching",
    });
  });

  it("tells a failed read from a marketplace that has no code yet", () => {
    const failed = channelCodeLookup("shopee", { code: undefined, failure: "Sem conexão." });
    const none = channelCodeLookup("shopee", { code: null, failure: null });

    expect(failed).toMatchObject({ reason: expect.stringContaining("Sem conexão.") });
    expect(none).toMatchObject({ reason: expect.stringContaining("ainda não liberou") });
  });
});

describe("channelDispatch", () => {
  it("lets a Mercado Livre parcel ship with the channel's code when the channel named no carrier", () => {
    const dispatch = channelDispatch({ ...parcel, trackingCode: "45071234567" });

    const update = shipmentUpdateSchema.safeParse({
      shipmentId: "36e45c9e-8db0-4c67-b889-6c2fc1c19087",
      status: "shipped",
      carrier: dispatch.carrier ?? "",
      trackingCode: "45071234567",
    });

    expect(dispatch.trackingFromChannel).toBe("do Mercado Livre");
    expect(dispatch.carrier).toBe("Envio do Mercado Livre");
    expect(update.success).toBe(true);
  });

  it("keeps the carrier the channel named", () => {
    const dispatch = channelDispatch({ ...parcel, carrier: "Correios", trackingCode: "AA1BR" });

    expect(dispatch.carrier).toBe("Correios");
  });

  it("says where the code comes from while the channel has not sent it", () => {
    const dispatch = channelDispatch(parcel);

    expect(dispatch.trackingFromChannel).toBeNull();
    expect(dispatch.trackingHint).toContain("depois que você imprime a etiqueta do marketplace");
  });

  it("fills carrier and code with what was read from the marketplace", () => {
    const lookup = { kind: "found", trackingCode: "BR2512345678Q" } as const;

    const dispatch = channelDispatch({ ...parcel, marketplace: "shopee", lookup });

    expect(dispatch).toEqual({
      trackingFromChannel: "da Shopee",
      carrier: "Envio da Shopee",
      trackingCode: "BR2512345678Q",
      trackingHint: null,
    });
  });

  it("keeps the parcel's own code over the one read from the marketplace", () => {
    const lookup = { kind: "found", trackingCode: "BR9999999999Z" } as const;

    const dispatch = channelDispatch({ ...parcel, trackingCode: "AA1BR", lookup });

    expect(dispatch.trackingCode).toBe("AA1BR");
  });

  it("says the code is being searched, with the carrier already filled", () => {
    const dispatch = channelDispatch({ ...parcel, lookup: { kind: "searching" } });

    expect(dispatch.trackingCode).toBeNull();
    expect(dispatch.trackingHint).toBe("Buscando o código...");
    expect(dispatch.carrier).toBe("Envio do Mercado Livre");
  });

  it("gives the reason under the field when the marketplace has no code", () => {
    const lookup = { kind: "missing", reason: "A Shopee ainda não liberou o código." } as const;

    const dispatch = channelDispatch({ ...parcel, marketplace: "shopee", lookup });

    expect(dispatch.trackingCode).toBeNull();
    expect(dispatch.trackingFromChannel).toBeNull();
    expect(dispatch.trackingHint).toBe("A Shopee ainda não liberou o código.");
  });

  it("gives no hint when the supplier ships with its own label", () => {
    const dispatch = channelDispatch({ ...parcel, marketplace: "shopee", labelFromChannel: false });

    expect(dispatch.trackingHint).toBeNull();
    expect(dispatch.carrier).toBeNull();
  });

  it("leaves a dispatched parcel as it is", () => {
    const dispatch = channelDispatch({ ...parcel, dispatched: true, trackingCode: "AA1BR" });

    expect(dispatch).toEqual({
      trackingFromChannel: null,
      carrier: null,
      trackingCode: "AA1BR",
      trackingHint: null,
    });
  });
});
