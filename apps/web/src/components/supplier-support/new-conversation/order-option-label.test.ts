import { afterAll, beforeAll, describe, expect, test } from "vitest";

// A browser far from Brazil: the label must still show the São Paulo day.
const BROWSER_TIME_ZONE = "Asia/Tokyo";
const originalTimeZone = process.env.TZ;

describe("orderOptionLabel", () => {
  beforeAll(() => {
    process.env.TZ = BROWSER_TIME_ZONE;
  });

  afterAll(() => {
    // Assigning undefined to process.env stores the string "undefined", an invalid zone.
    if (originalTimeZone === undefined) {
      delete process.env.TZ;
      return;
    }
    process.env.TZ = originalTimeZone;
  });

  test("shows the São Paulo day of an order placed late in the evening", async () => {
    // Loaded after the zone change, so the formatter is built in the browser's zone.
    const { orderOptionLabel } = await import("./order-option-label");
    // 23:30 on 01/12 in São Paulo is 02/12 in UTC and in Tokyo.
    const order = {
      externalOrderId: "2000019757133414",
      orderedAt: new Date("2026-12-02T02:30:00Z"),
    };

    const label = orderOptionLabel(order);

    expect(label).toBe("Pedido #2000019757133414 · 01/12");
  });
});
