import { describe, expect, it } from "vitest";
import { type LabelCandidate, labelRefusal, planLabelBatch } from "./batch-labels";

const candidate: LabelCandidate = {
  id: "s1",
  orderId: "o1",
  tenantId: "t1",
  status: "accepted",
  orderStatus: "paid",
  storeId: "store-a",
  shopName: "Ana Moda",
  marketplace: "mercado_livre",
  manualSale: false,
  resellerLabelFormat: null,
  preparationHold: null,
};

describe("labelRefusal", () => {
  it("asks the marketplace for a Mercado Livre parcel still in the supplier's hands", () => {
    expect(labelRefusal(candidate, "pdf")).toBeNull();
  });

  it("refuses a parcel of another channel", () => {
    expect(labelRefusal({ ...candidate, marketplace: "manual" }, "pdf")).toMatch(/própria/);
  });

  it("asks the marketplace for a Shopee parcel printed on a common printer", () => {
    expect(labelRefusal({ ...candidate, marketplace: "shopee" }, "pdf")).toBeNull();
  });

  it("refuses a Shopee parcel when the Zebra printer is chosen, since Shopee prints PDF only", () => {
    expect(labelRefusal({ ...candidate, marketplace: "shopee" }, "zpl")).toMatch(/só em PDF/);
  });

  it("prints a Mercado Livre parcel on the Zebra printer", () => {
    expect(labelRefusal(candidate, "zpl")).toBeNull();
  });

  it("sends a TikTok Shop parcel to its own order, since its label prints one at a time", () => {
    expect(labelRefusal({ ...candidate, marketplace: "tiktok_shop" }, "pdf")).toBe(
      "A etiqueta do TikTok Shop sai uma por vez: abra o pedido e imprima por lá.",
    );
  });

  it("sends the supplier to the reseller while a sale typed in by hand has no label file", () => {
    const typedIn = { ...candidate, marketplace: "shopee", manualSale: true };

    expect(labelRefusal(typedIn, "pdf")).toMatch(/ainda não enviou a etiqueta/);
  });

  it("prints the file the reseller sent only on the printer it was made for", () => {
    const typedIn = {
      ...candidate,
      marketplace: "tiktok_shop",
      manualSale: true,
      resellerLabelFormat: "pdf",
    } as const;

    expect(labelRefusal(typedIn, "pdf")).toBeNull();
    expect(labelRefusal(typedIn, "zpl")).toMatch(/escolha a impressora comum/);
    expect(labelRefusal({ ...typedIn, resellerLabelFormat: "zpl" }, "pdf")).toMatch(
      /escolha a impressora térmica/,
    );
    expect(labelRefusal({ ...typedIn, preparationHold: "payment" }, "pdf")).toMatch(/pagamento/);
  });

  it("refuses a parcel that already left", () => {
    expect(labelRefusal({ ...candidate, status: "shipped" }, "pdf")).toMatch(/já saiu/);
  });

  it("refuses a sale not released for shipping", () => {
    expect(labelRefusal({ ...candidate, orderStatus: "cancelled" }, "pdf")).toMatch(/liberação/);
  });

  it("refuses a parcel still waiting for the reseller's payment", () => {
    expect(
      labelRefusal({ ...candidate, status: "forwarded", preparationHold: "payment" }, "pdf"),
    ).toBe("Aguardando pagamento do revendedor.");
  });

  it("refuses a parcel that is not the supplier's", () => {
    expect(labelRefusal(undefined, "pdf")).toMatch(/fora da sua lista/);
  });
});

describe("planLabelBatch", () => {
  it("groups the printable parcels by reseller store and reports the others", () => {
    const other = { ...candidate, id: "s2", orderId: "o2", storeId: "store-b" };
    const same = { ...candidate, id: "s3", orderId: "o3" };

    const plan = planLabelBatch(["s1", "s2", "s3", "missing"], [candidate, other, same], "pdf");

    expect(plan.stores.map((group) => group.map((item) => item.id))).toEqual([
      ["s1", "s3"],
      ["s2"],
    ]);
    expect(plan.refused).toEqual([
      { shipmentId: "missing", printed: false, reason: expect.stringMatching(/fora da sua lista/) },
    ]);
  });

  it("keeps the files the reseller sent out of the marketplace calls", () => {
    const typedIn = {
      ...candidate,
      id: "s4",
      manualSale: true,
      resellerLabelFormat: "pdf",
    } as const;

    const plan = planLabelBatch(["s1", "s4"], [candidate, typedIn], "pdf");

    expect(plan.sent.map((item) => item.id)).toEqual(["s4"]);
    expect(plan.stores.flat().map((item) => item.id)).toEqual(["s1"]);
  });
});
