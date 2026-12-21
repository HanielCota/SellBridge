import { describe, expect, it } from "vitest";
import { buildPreferenceRows, hiddenNotificationKinds } from "./notification-preferences";

describe("buildPreferenceRows", () => {
  it("lists every event with the default when nothing was saved", () => {
    const rows = buildPreferenceRows([], "seller");
    const sale = rows.find((row) => row.event === "sale_paid");
    expect(sale).toMatchObject({
      label: "Venda paga",
      channels: {
        in_app: { available: true, enabled: true },
        email: { available: true, enabled: false },
      },
    });
    const delivered = rows.find((row) => row.event === "order_delivered");
    expect(delivered?.channels.in_app).toEqual({ available: true, enabled: true });
    const expired = rows.find((row) => row.event === "store_expired");
    expect(expired?.channels.email).toEqual({ available: true, enabled: false });
  });

  it("offers every notice an e-mail switch that starts off, but the listing paused at a loss", () => {
    for (const row of buildPreferenceRows([], "seller")) {
      expect(row.channels.email).toEqual({
        available: true,
        enabled: row.event === "listing_loss_paused",
      });
    }
  });

  it("shows the e-mail switch on once the person turned it on", () => {
    const rows = buildPreferenceRows(
      [{ event: "sale_paid", channel: "email", enabled: true }],
      "seller",
    );
    expect(rows.find((row) => row.event === "sale_paid")?.channels.email).toEqual({
      available: true,
      enabled: true,
    });
  });

  it("leaves the team's notices out of the reseller's screen", () => {
    expect(buildPreferenceRows([], "seller").map((row) => row.event)).not.toContain(
      "ticket_created",
    );
  });

  it("offers a supplier only the notices that reach a supplier, not the reseller's", () => {
    expect(buildPreferenceRows([], "supplier").map((row) => row.event)).toEqual([
      "support_reply",
      "supplier_conversation",
      "invoice_attention",
      "store_order_message",
    ]);
  });

  it("leaves the supplier's stopped-note notice out of the reseller's screen", () => {
    expect(buildPreferenceRows([], "seller").map((row) => row.event)).not.toContain(
      "invoice_attention",
    );
  });

  it("leaves the stores' order messages out of the reseller's screen", () => {
    expect(buildPreferenceRows([], "seller").map((row) => row.event)).not.toContain(
      "store_order_message",
    );
  });

  it("shows the saved choice over the default", () => {
    const rows = buildPreferenceRows(
      [{ event: "store_expired", channel: "in_app", enabled: false }],
      "seller",
    );
    expect(rows.find((row) => row.event === "store_expired")?.channels.in_app.enabled).toBe(false);
  });
});

describe("hiddenNotificationKinds", () => {
  it("hides from the bell the kinds whose in-app notice was turned off", () => {
    const hidden = hiddenNotificationKinds([
      { event: "sale_paid", channel: "in_app", enabled: false },
      { event: "store_expired", channel: "in_app", enabled: true },
      { event: "listing_failed", channel: "email", enabled: false },
    ]);
    expect([...hidden]).toEqual(["sale"]);
  });
});

describe("hiddenNotificationKinds for notices that left e-mail", () => {
  it("hides the issued notes and delivered orders the person turned off in the app", () => {
    const hidden = hiddenNotificationKinds([
      { event: "invoice_authorized", channel: "in_app", enabled: false },
      { event: "order_delivered", channel: "in_app", enabled: false },
    ]);

    expect([...hidden]).toEqual(["invoice_issued", "order_delivered"]);
  });
});

describe("hiddenNotificationKinds for the supplier address notice", () => {
  it("keeps the reconnect warnings when only the supplier address notice is turned off", () => {
    const hidden = hiddenNotificationKinds([
      { event: "store_pickup_address", channel: "in_app", enabled: false },
    ]);

    expect([...hidden]).toEqual(["store_pickup_address"]);
  });
});
