import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { describe, expect, it } from "vitest";
import { canMarkOutOfStock, isMarkedOutOfStock, outOfStockMarkedMessage } from "./out-of-stock";

const at = (iso: string) => new Date(iso);

describe("isMarkedOutOfStock", () => {
  it("is marked when the newest entry is the supplier's out-of-stock note, whatever the order", () => {
    const events = [
      { note: SUPPLIER_OUT_OF_STOCK_NOTE, createdAt: at("2026-12-08T12:00:00Z") },
      { note: "", createdAt: at("2026-12-08T10:00:00Z") },
    ];

    expect(isMarkedOutOfStock(events)).toBe(true);
    expect(isMarkedOutOfStock(events.toReversed())).toBe(true);
  });

  it("is clear once a later entry follows the mark", () => {
    const events = [
      { note: SUPPLIER_OUT_OF_STOCK_NOTE, createdAt: at("2026-12-08T10:00:00Z") },
      { note: "O item chegou", createdAt: at("2026-12-08T11:00:00Z") },
    ];

    expect(isMarkedOutOfStock(events)).toBe(false);
  });

  it("is clear with no history", () => {
    expect(isMarkedOutOfStock([])).toBe(false);
  });
});

describe("canMarkOutOfStock", () => {
  it("offers the mark only before the parcel is ready", () => {
    const before: FulfillmentStatus[] = ["forwarded", "accepted", "picking"];

    expect(before.every((status) => canMarkOutOfStock(status))).toBe(true);
    expect(canMarkOutOfStock("ready")).toBe(false);
    expect(canMarkOutOfStock("shipped")).toBe(false);
  });
});

describe("outOfStockMarkedMessage", () => {
  it("says only the reseller was told when no product had units left to zero", () => {
    const message = outOfStockMarkedMessage([]);

    expect(message.title).toBe("Avisamos o revendedor que o item está sem estoque.");
    expect(message.description).toBeUndefined();
  });

  it("counts the products whose sales stopped", () => {
    const zeroed = [
      { title: "Camiseta", followsErp: false },
      { title: "Boné", followsErp: false },
    ];

    const message = outOfStockMarkedMessage(zeroed);

    expect(message.title).toBe("Paramos as vendas de 2 produtos e avisamos o revendedor.");
    expect(message.description).toBeUndefined();
  });

  it("asks to zero Bling too when a product's stock comes from Bling", () => {
    const message = outOfStockMarkedMessage([{ title: "Camiseta", followsErp: true }]);

    expect(message.title).toBe("Paramos as vendas do produto e avisamos o revendedor.");
    expect(message.description).toContain("Bling");
  });
});
