import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orders, storeConnections, webhookEvents } from "../schema/index.ts";
import { createTestDatabase, createTestTenants } from "../testing/fixtures.ts";
import { countRecentOrderNotices, storeOrderNoticesOf } from "./order-notices.ts";

const database = createTestDatabase();
const run = randomUUID().slice(0, 8).toUpperCase();
const tenants = await createTestTenants(database, 1);
const tenantId = tenants.ids[0] ?? "";
const storeIds = {
  shopee: randomUUID(),
  mercadoLivre: randomUUID(),
  tiktokShop: randomUUID(),
  neverSold: randomUUID(),
};
// Far in the future, so the shared test database holds no other sale in these windows.
const SINCE = new Date("2099-01-01T00:00:00Z");
const at = (day: string, time: string) => new Date(`2099-06-${day}T${time}Z`);
const orderNumbers = {
  byNotice: `S${run}A`,
  checkOnly: `S${run}B`,
  lateNotice: `S${run}C`,
  mercadoLivre: `9${Date.now()}`,
  tiktokShop: `57${Date.now()}`,
};
const webhookIds: string[] = [];

function order(storeConnectionId: string, externalOrderId: string, createdAt: Date) {
  return {
    tenantId,
    storeConnectionId,
    externalOrderId,
    status: "paid" as const,
    totalCents: 5000,
    orderedAt: new Date(createdAt.getTime() - 60_000),
    createdAt,
  };
}

type NoticeMarketplace = "shopee" | "mercado_livre" | "tiktok_shop";
const NOTICE_TOPICS: Record<NoticeMarketplace, string> = {
  shopee: "order_status",
  mercado_livre: "orders_v2",
  tiktok_shop: "order_status_change",
};
function store(id: string, marketplace: NoticeMarketplace) {
  return {
    id,
    tenantId,
    marketplace,
    externalShopId: `shop-${id}`,
    shopName: `Loja ${marketplace}`,
    status: "connected" as const,
  };
}

function notice(marketplace: NoticeMarketplace, rawPayload: object, receivedAt: Date) {
  return {
    marketplace,
    externalEventId: `notice-${randomUUID()}`,
    topic: NOTICE_TOPICS[marketplace],
    rawPayload,
    signatureValid: true,
    receivedAt,
  };
}

const shopeeNotice = (ordersn: string) => ({ code: 3, shop_id: 1, data: { ordersn } });

beforeAll(async () => {
  await database
    .insert(storeConnections)
    .values([
      store(storeIds.shopee, "shopee"),
      store(storeIds.mercadoLivre, "mercado_livre"),
      store(storeIds.tiktokShop, "tiktok_shop"),
      store(storeIds.neverSold, "shopee"),
    ]);
  await database
    .insert(orders)
    .values([
      order(storeIds.shopee, orderNumbers.byNotice, at("01", "10:00:00")),
      order(storeIds.shopee, orderNumbers.checkOnly, at("02", "10:00:00")),
      order(storeIds.shopee, orderNumbers.lateNotice, at("03", "10:00:00")),
      order(storeIds.mercadoLivre, orderNumbers.mercadoLivre, at("01", "10:00:00")),
      order(storeIds.tiktokShop, orderNumbers.tiktokShop, at("01", "10:00:00")),
    ]);
  const inserted = await database
    .insert(webhookEvents)
    .values([
      notice("shopee", shopeeNotice(orderNumbers.byNotice), at("01", "09:59:55")),
      // An unsigned post naming the order is not the marketplace's notice.
      {
        ...notice("shopee", shopeeNotice(orderNumbers.checkOnly), at("02", "09:59:55")),
        signatureValid: false,
      },
      notice("shopee", shopeeNotice(orderNumbers.lateNotice), at("03", "11:00:00")),
      notice(
        "mercado_livre",
        { resource: `/orders/${orderNumbers.mercadoLivre}`, user_id: 1 },
        at("01", "09:59:58"),
      ),
      notice(
        "tiktok_shop",
        {
          type: 1,
          shop_id: "1",
          data: { order_id: orderNumbers.tiktokShop, order_status: "AWAITING_SHIPMENT" },
        },
        at("01", "09:59:57"),
      ),
    ])
    .returning({ id: webhookEvents.id });
  webhookIds.push(...inserted.map((row) => row.id));
});

afterAll(async () => {
  await database.delete(webhookEvents).where(inArray(webhookEvents.id, webhookIds));
  await database.delete(orders).where(inArray(orders.storeConnectionId, Object.values(storeIds)));
  await database
    .delete(storeConnections)
    .where(inArray(storeConnections.id, Object.values(storeIds)));
  await tenants.cleanup();
});

describe("countRecentOrderNotices", () => {
  it("counts the sales that came without a signed notice before they were stored", async () => {
    const counts = await countRecentOrderNotices(database, "shopee", SINCE);

    expect(counts).toEqual({ orders: 3, withoutNotice: 2 });
  });

  it("matches a Mercado Livre notice by its order resource", async () => {
    const counts = await countRecentOrderNotices(database, "mercado_livre", SINCE);

    expect(counts).toEqual({ orders: 1, withoutNotice: 0 });
  });
});

describe("storeOrderNoticesOf", () => {
  it("gives the newest sale and the newest one without a notice in the window", async () => {
    const notices = await storeOrderNoticesOf(database, Object.values(storeIds), SINCE);

    expect(notices.get(storeIds.shopee)).toEqual({
      lastOrderAt: at("03", "10:00:00"),
      lastOrderWithoutNoticeAt: at("03", "10:00:00"),
    });
    expect(notices.get(storeIds.mercadoLivre)).toEqual({
      lastOrderAt: at("01", "10:00:00"),
      lastOrderWithoutNoticeAt: null,
    });
  });

  it("matches a TikTok Shop notice by its order id", async () => {
    const counts = await countRecentOrderNotices(database, "tiktok_shop", SINCE);

    expect(counts).toEqual({ orders: 1, withoutNotice: 0 });
  });

  it("leaves out a store that never sold", async () => {
    const notices = await storeOrderNoticesOf(database, [storeIds.neverSold], SINCE);

    expect(notices.has(storeIds.neverSold)).toBe(false);
  });

  it("ignores sales without a notice from before the window", async () => {
    const notices = await storeOrderNoticesOf(database, [storeIds.shopee], at("04", "00:00:00"));

    expect(notices.get(storeIds.shopee)?.lastOrderWithoutNoticeAt).toBeNull();
  });
});
