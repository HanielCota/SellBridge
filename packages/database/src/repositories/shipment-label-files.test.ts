import { randomUUID } from "node:crypto";
import { type FulfillmentStatus, SHIPMENT_ACTORS } from "@sellbridge/shared/schemas";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orders, orderShipments, shipmentEvents, shipmentLabelFiles } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testLabelUpload,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  forwardOrder,
  getFulfillmentDetail,
  getSupplierShipment,
  reforwardShipment,
} from "./fulfillment.ts";
import { recordManualOrder } from "./orders.ts";
import {
  deleteFinishedLabelFiles,
  type ParcelLabelOwner,
  putParcelLabel,
  readParcelLabels,
} from "./shipment-label-files.ts";
import { recordLabelsPrinted } from "./shipment-labels.ts";
import { ensureManualStore, upsertStoreConnection } from "./stores.ts";
import { getSupplierPanelShipment } from "./supplier-panel-orders-detail.ts";

const NOW = new Date("2026-12-23T12:00:00Z");
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const LEFT_ALREADY = "O pacote já saiu ou foi cancelado";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let bag: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let shoe: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantId = "";
let typedStoreId = "";
let connectedStoreId = "";

const daysBefore = (days: number) => new Date(NOW.getTime() - days * DAY_IN_MS);

async function testProduct(sku: string) {
  return createTestSupplierProduct(database, {
    sku,
    title: sku,
    costCents: 1790,
    suggestedPriceCents: 2990,
    stock: 500,
  });
}

async function typedSale(products: readonly { productId: string }[] = [bag]) {
  const sale = await recordManualOrder(database, tenantId, typedStoreId, {
    externalOrderId: `TYPED-${randomUUID()}`,
    orderedAt: NOW,
    buyerName: "Maria Silva",
    marketplaceFeeCents: 0,
    items: products.map(({ productId }) => ({
      supplierProductId: productId,
      title: "Produto",
      quantity: 1,
      unitPriceCents: 2990,
      costCents: 1790,
    })),
  });
  return sale.orderId;
}

const forward = async (orderId: string, label: string | null = "%PDF-first") =>
  forwardOrder(database, tenantId, {
    orderId,
    address: testAddress,
    notes: "",
    label: label === null ? null : testLabelUpload(label),
  });

async function parcelWithLabel() {
  const orderId = await typedSale();
  const [link] = await forward(orderId);
  if (link === undefined) {
    throw new Error("parcel not created");
  }
  return { orderId, ...link };
}

const contentOf = async (shipmentId: string) => {
  const files = await Promise.all(
    [bag, shoe].map(({ supplierId }) => readParcelLabels(database, { supplierId }, [shipmentId])),
  );
  return files.flat().map((file) => file.contentEnc.toString());
};

async function moveParcel(shipmentId: string, status: FulfillmentStatus, at: Date) {
  await database.update(orderShipments).set({ status }).where(eq(orderShipments.id, shipmentId));
  await database
    .insert(shipmentEvents)
    .values({ shipmentId, status, actor: SHIPMENT_ACTORS.supplier, createdAt: at });
}

const fileIsKept = async (shipmentId: string) =>
  (await database.$count(shipmentLabelFiles, eq(shipmentLabelFiles.shipmentId, shipmentId))) === 1;

beforeAll(async () => {
  [tenants, bag, shoe] = await Promise.all([
    createTestTenantPair(database),
    testProduct("LABEL-BAG"),
    testProduct("LABEL-SHOE"),
  ]);
  tenantId = tenants.tenantA;
  typedStoreId = await ensureManualStore(database, tenantId, "shopee");
  const connected = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `label-${randomUUID()}`),
    marketplace: "shopee",
  });
  connectedStoreId = connected.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await Promise.all([bag.cleanup(), shoe.cleanup()]);
  await database.$client.end();
});

describe("forwarding a sale typed by hand", () => {
  it("keeps the label with the parcel the supplier receives", async () => {
    const { orderId, shipmentId, token, supplierId } = await parcelWithLabel();

    const [link, panel, detail] = await Promise.all([
      getSupplierShipment(database, token),
      getSupplierPanelShipment(database, { supplierId, shipmentId }),
      getFulfillmentDetail(database, tenantId, orderId),
    ]);

    expect(await contentOf(shipmentId)).toEqual([`${shipmentId}:%PDF-first`]);
    expect(link).toMatchObject({ resellerLabelFormat: "pdf", resellerLabelReplacedAt: null });
    expect(panel).toMatchObject({ resellerLabelFormat: "pdf", labelState: "pending" });
    expect(detail.shipments).toMatchObject([{ resellerLabelFormat: "pdf" }]);
  });

  it("is refused without the label, and creates no parcel", async () => {
    const orderId = await typedSale();

    await expect(forward(orderId, null)).rejects.toMatchObject({ code: "VALIDATION" });

    expect(await database.$count(orderShipments, eq(orderShipments.orderId, orderId))).toBe(0);
  });

  it("goes without a label when two suppliers ship it: each parcel gets its own later", async () => {
    const orderId = await typedSale([bag, shoe]);
    const links = await forward(orderId, null);
    const [first, second] = links.map((link) => link.shipmentId);
    if (first === undefined || second === undefined) {
      throw new Error("expected two parcels");
    }

    await putParcelLabel(database, {
      tenantId,
      orderId,
      shipmentId: first,
      upload: testLabelUpload("%PDF-mine"),
    });

    expect(await contentOf(first)).toEqual([`${first}:%PDF-mine`]);
    expect(await contentOf(second)).toEqual([]);
  });
});

describe("readParcelLabels", () => {
  it("gives each supplier and reseller only their own parcels", async () => {
    const { orderId, shipmentId, supplierId } = await parcelWithLabel();
    const read = async (owner: ParcelLabelOwner) =>
      (await readParcelLabels(database, owner, [shipmentId])).length;

    expect(await read({ supplierId })).toBe(1);
    expect(await read({ tenantId, orderId })).toBe(1);
    expect(await read({ supplierId: shoe.supplierId })).toBe(0);
    expect(await read({ tenantId: tenants.tenantB, orderId })).toBe(0);
    expect(await read({ tenantId, orderId: randomUUID() })).toBe(0);
  });
});

describe("putParcelLabel", () => {
  it("changes the file, marks it as not printed and tells the supplier", async () => {
    const { orderId, shipmentId, supplierId } = await parcelWithLabel();
    await recordLabelsPrinted(database, [{ orderId, supplierShipmentId: shipmentId }]);

    const result = await putParcelLabel(database, {
      tenantId,
      orderId,
      shipmentId,
      upload: testLabelUpload("^XA^XZ"),
    });

    const panel = await getSupplierPanelShipment(database, { supplierId, shipmentId });
    expect(result).toEqual({ replaced: true });
    expect(await contentOf(shipmentId)).toEqual([`${shipmentId}:^XA^XZ`]);
    expect(panel).toMatchObject({
      labelState: "pending",
      resellerLabelFormat: "zpl",
      resellerLabelReplacedAt: expect.any(Date),
    });
    expect(panel.events.at(-1)?.note).toContain("Etiqueta trocada");
  });

  it("starts as not printed when the parcel goes out again after its file was deleted", async () => {
    const { orderId, shipmentId, supplierId } = await parcelWithLabel();
    await recordLabelsPrinted(database, [{ orderId, supplierShipmentId: shipmentId }]);
    await moveParcel(shipmentId, "cancelled", daysBefore(8));
    await deleteFinishedLabelFiles(database, NOW);
    await reforwardShipment(database, tenantId, shipmentId);

    const result = await putParcelLabel(database, {
      tenantId,
      orderId,
      shipmentId,
      upload: testLabelUpload("%PDF-again"),
    });

    const [panel, detail] = await Promise.all([
      getSupplierPanelShipment(database, { supplierId, shipmentId }),
      getFulfillmentDetail(database, tenantId, orderId),
    ]);
    expect(result).toEqual({ replaced: false });
    expect(await contentOf(shipmentId)).toEqual([`${shipmentId}:%PDF-again`]);
    expect(panel).toMatchObject({ labelState: "pending", resellerLabelFormat: "pdf" });
    expect(detail.shipments).toMatchObject([{ labelPrintCount: 0 }]);
  });

  it("refuses another reseller", async () => {
    const { orderId, shipmentId } = await parcelWithLabel();

    const change = putParcelLabel(database, {
      tenantId: tenants.tenantB,
      orderId,
      shipmentId,
      upload: testLabelUpload("%PDF-intruder"),
    });

    await expect(change).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await contentOf(shipmentId)).toEqual([`${shipmentId}:%PDF-first`]);
  });

  it("refuses a parcel named under another order", async () => {
    const mine = await parcelWithLabel();
    const other = await parcelWithLabel();

    const change = putParcelLabel(database, {
      tenantId,
      orderId: mine.orderId,
      shipmentId: other.shipmentId,
      upload: testLabelUpload(),
    });

    await expect(change).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it.each(["shipped", "delivered", "cancelled"] as const)(
    "refuses a parcel that is %s",
    async (status) => {
      const { orderId, shipmentId } = await parcelWithLabel();
      await moveParcel(shipmentId, status, NOW);

      const change = putParcelLabel(database, {
        tenantId,
        orderId,
        shipmentId,
        upload: testLabelUpload(),
      });

      await expect(change).rejects.toThrow(LEFT_ALREADY);
    },
  );
});

describe("when the connected store takes the sale over", () => {
  it("stops offering the file, refuses a new one and deletes it", async () => {
    const { orderId, shipmentId, token, supplierId } = await parcelWithLabel();
    await database
      .update(orders)
      .set({ storeConnectionId: connectedStoreId })
      .where(eq(orders.id, orderId));

    const change = putParcelLabel(database, {
      tenantId,
      orderId,
      shipmentId,
      upload: testLabelUpload(),
    });

    await expect(change).rejects.toThrow("vem da sua loja");
    expect(await contentOf(shipmentId)).toEqual([]);
    expect(await getSupplierShipment(database, token)).toMatchObject({ resellerLabelFormat: null });
    expect(await getSupplierPanelShipment(database, { supplierId, shipmentId })).toMatchObject({
      labelState: "pending",
      manualSale: false,
    });
    await deleteFinishedLabelFiles(database, NOW);
    expect(await fileIsKept(shipmentId)).toBe(false);
  });
});

describe("deleteFinishedLabelFiles", () => {
  it.each([
    ["delivered just now", "delivered", 0, false],
    ["back just now", "returned", 0, false],
    ["cancelled 6 days ago", "cancelled", 6, true],
    ["cancelled 8 days ago", "cancelled", 8, false],
    ["on its way for 29 days", "shipped", 29, true],
    ["on its way for 31 days", "shipped", 31, false],
  ] as const)("a parcel %s", async (_case, status, days, kept) => {
    const { shipmentId } = await parcelWithLabel();
    await moveParcel(shipmentId, status, daysBefore(days));

    await deleteFinishedLabelFiles(database, NOW);

    expect(await fileIsKept(shipmentId)).toBe(kept);
  });

  it.each([
    [59, true],
    [61, false],
  ])("a parcel that never left, its label sent %i days ago", async (days, kept) => {
    const { shipmentId } = await parcelWithLabel();
    await database
      .update(shipmentLabelFiles)
      .set({ createdAt: daysBefore(days) })
      .where(eq(shipmentLabelFiles.shipmentId, shipmentId));

    await deleteFinishedLabelFiles(database, NOW);

    expect(await fileIsKept(shipmentId)).toBe(kept);
  });

  it.each([
    [31, false],
    [29, true],
  ])(
    "counts from the day the parcel left, %i days ago, not from a later note",
    async (days, kept) => {
      const { shipmentId } = await parcelWithLabel();
      await moveParcel(shipmentId, "shipped", daysBefore(days));
      await moveParcel(shipmentId, "shipped", daysBefore(2));

      await deleteFinishedLabelFiles(database, NOW);

      expect(await fileIsKept(shipmentId)).toBe(kept);
    },
  );

  it("counts a parcel cancelled twice from the last cancellation", async () => {
    const { shipmentId } = await parcelWithLabel();
    await moveParcel(shipmentId, "cancelled", daysBefore(20));
    await moveParcel(shipmentId, "forwarded", daysBefore(19));
    await moveParcel(shipmentId, "cancelled", daysBefore(2));

    await deleteFinishedLabelFiles(database, NOW);

    expect(await fileIsKept(shipmentId)).toBe(true);
  });

  it("goes with the order when the account is deleted", async () => {
    const { orderId, shipmentId } = await parcelWithLabel();

    await database.delete(orders).where(eq(orders.id, orderId));

    expect(await fileIsKept(shipmentId)).toBe(false);
  });
});
