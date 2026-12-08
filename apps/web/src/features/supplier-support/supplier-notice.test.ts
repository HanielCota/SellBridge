import { describe, expect, test } from "vitest";
import {
  assertSupplierNoticeAllowed,
  assertSupplierNoticeSize,
  MAX_SUPPLIER_NOTICE_RECIPIENTS,
  oneStorePerReseller,
} from "./supplier-notice";

const NOW = new Date("2026-12-04T15:00:00Z");

describe("oneStorePerReseller", () => {
  test("keeps the first store of a reseller with two stores", () => {
    const stores = [
      { tenantId: "ana", storeConnectionId: "ana-1" },
      { tenantId: "bruno", storeConnectionId: "bruno-1" },
      { tenantId: "ana", storeConnectionId: "ana-2" },
    ];

    const picked = oneStorePerReseller(stores);

    expect(picked.map((store) => store.storeConnectionId)).toEqual(["ana-1", "bruno-1"]);
  });
});

describe("assertSupplierNoticeSize", () => {
  test("refuses a notice with no store to receive it", () => {
    expect(() => assertSupplierNoticeSize(0)).toThrow("Nenhuma loja vende");
  });

  test("accepts the limit itself", () => {
    expect(() => assertSupplierNoticeSize(MAX_SUPPLIER_NOTICE_RECIPIENTS)).not.toThrow();
  });

  test("refuses one reseller above the limit", () => {
    expect(() => assertSupplierNoticeSize(MAX_SUPPLIER_NOTICE_RECIPIENTS + 1)).toThrow(
      "mais que o limite",
    );
  });
});

describe("assertSupplierNoticeAllowed", () => {
  test("accepts a person who never opened a conversation", () => {
    expect(() => assertSupplierNoticeAllowed(null, NOW)).not.toThrow();
  });

  test("refuses a second send within the minute", () => {
    const lastOpenedAt = new Date(NOW.getTime() - 30_000);

    expect(() => assertSupplierNoticeAllowed(lastOpenedAt, NOW)).toThrow("Espere 1 minuto");
  });

  test("accepts a send once the minute has passed", () => {
    const lastOpenedAt = new Date(NOW.getTime() - 60_000);

    expect(() => assertSupplierNoticeAllowed(lastOpenedAt, NOW)).not.toThrow();
  });
});
