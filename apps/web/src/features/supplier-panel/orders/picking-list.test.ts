import { describe, expect, it } from "vitest";
import { type PickingParcel, pickingList, pickingOrder } from "./picking-list";

function parcel(
  id: string,
  items: { title: string; sku: string; quantity?: number; imageUrl?: string | null }[],
): PickingParcel {
  return {
    id,
    externalOrderId: `BR${id}`,
    items: items.map((item) => ({ imageUrl: null, quantity: 1, ...item })),
  };
}

const dressM = { title: "Vestido midi - Preto M", sku: "VES-M" };
const dressP = { title: "Vestido midi - Preto P", sku: "VES-P" };
const dressG = { title: "Vestido midi - Preto G", sku: "VES-G" };
const blouse = { title: "Blusa de linho - Branca M", sku: "BLU-M" };

describe("pickingList", () => {
  it("adds up each product across the parcels", () => {
    const list = pickingList([
      parcel("1", [{ ...dressM, quantity: 2 }]),
      parcel("2", [dressM, blouse]),
    ]);

    expect(list.lines.map((line) => [line.sku, line.quantity])).toEqual([
      ["BLU-M", 1],
      ["VES-M", 3],
    ]);
    expect(list.parcelCount).toBe(2);
    expect(list.pieceCount).toBe(4);
  });

  it("orders a model's sizes as the shelf runs, P before M before G", () => {
    const list = pickingList([parcel("1", [dressG]), parcel("2", [dressM]), parcel("3", [dressP])]);

    expect(list.lines.map((line) => line.sku)).toEqual(["VES-P", "VES-M", "VES-G"]);
  });

  it("tells products without a code apart by their title", () => {
    const list = pickingList([
      parcel("1", [{ title: "Bolsa palha", sku: " " }]),
      parcel("2", [{ title: "Bolsa couro", sku: "" }]),
    ]);

    expect(list.lines.map((line) => line.title)).toEqual(["Bolsa couro", "Bolsa palha"]);
  });

  it("keeps the first photo a product has, even when an earlier parcel had none", () => {
    const list = pickingList([
      parcel("1", [{ ...blouse, imageUrl: null }]),
      parcel("2", [{ ...blouse, imageUrl: "https://example.com/blusa.jpg" }]),
    ]);

    expect(list.lines[0]?.imageUrl).toBe("https://example.com/blusa.jpg");
  });

  it("gives an empty list for no parcels", () => {
    expect(pickingList([])).toEqual({ parcelCount: 0, pieceCount: 0, lines: [] });
  });

  it("refuses a quantity that is not a whole number above zero", () => {
    expect(() => pickingList([parcel("1", [{ ...blouse, quantity: 0 }])])).toThrow(/quantity 0/);
  });
});

describe("pickingOrder", () => {
  it("sends the parcels in the order their products are on the list", () => {
    const ids = pickingOrder([parcel("1", [dressG]), parcel("2", [blouse]), parcel("3", [dressP])]);

    expect(ids).toEqual(["2", "3", "1"]);
  });

  it("places a parcel with several products where its first one on the list sits", () => {
    const ids = pickingOrder([parcel("1", [dressM]), parcel("2", [dressG, blouse])]);

    expect(ids).toEqual(["2", "1"]);
  });

  it("keeps the order number between parcels of the same product", () => {
    const ids = pickingOrder([parcel("9", [blouse]), parcel("3", [blouse])]);

    expect(ids).toEqual(["3", "9"]);
  });
});
