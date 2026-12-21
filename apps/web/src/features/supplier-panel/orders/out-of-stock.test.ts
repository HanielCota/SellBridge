import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { describe, expect, it } from "vitest";
import {
  canMarkOutOfStock,
  isMarkedOutOfStock,
  outOfStockMarkedMessage,
  parseUnitsLeft,
} from "./out-of-stock";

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
  it("says only the reseller was told when no product count changed", () => {
    const message = outOfStockMarkedMessage([]);

    expect(message.title).toBe("Avisamos o revendedor que o item está sem estoque.");
    expect(message.description).toBeUndefined();
  });

  it("counts the products whose sales stopped", () => {
    const changes = [
      { newStock: 0, followsErp: false },
      { newStock: 0, followsErp: false },
    ];

    const message = outOfStockMarkedMessage(changes);

    expect(message.title).toBe("Paramos as vendas de 2 produtos e avisamos o revendedor.");
    expect(message.description).toBeUndefined();
  });

  it("reminds to update Bling too when a product's stock comes from Bling", () => {
    const message = outOfStockMarkedMessage([{ newStock: 0, followsErp: true }]);

    expect(message.title).toBe("Paramos as vendas do produto e avisamos o revendedor.");
    expect(message.description).toBe("Lembre de atualizar o estoque no Bling também.");
  });

  it("says the stock was updated when the supplier still has some units", () => {
    const message = outOfStockMarkedMessage([{ newStock: 2, followsErp: false }]);

    expect(message.title).toBe("Atualizamos o estoque e avisamos o revendedor.");
  });
});

describe("parseUnitsLeft", () => {
  it.each([
    ["0", 0],
    [" 3 ", 3],
    ["10000000", 10_000_000],
  ])("reads %j as %s units", (text, units) => {
    expect(parseUnitsLeft(text)).toBe(units);
  });

  it.each(["", "  ", "-1", "2,5", "abc", "10000001"])("refuses %j", (text) => {
    expect(parseUnitsLeft(text)).toBeNull();
  });
});
