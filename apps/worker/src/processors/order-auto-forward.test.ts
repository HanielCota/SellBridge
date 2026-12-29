import { isForwardEmailFailureNote } from "@sellbridge/shared/forward-notes";
import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { ensureSellerCatalog } from "@sellbridge/database/repositories";
import { marketplaceError, sealShippingAddress } from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { OutgoingEmail } from "@sellbridge/shared/mailer";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { createAutoForwardProcessor, type AutoForwardDependencies } from "./order-auto-forward.ts";

const environment = createWorkerTestEnvironment();
const { database, cipher } = environment;
const appUrl = "https://app.sellbridge.test";
const supplierEmail = "pedidos@fornecedor-auto.test";
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let storeId = "";
let shopeeStoreId = "";

const address = {
  recipient: "Maria Silva",
  street: "Rua das Acácias",
  number: "321",
  complement: "",
  neighborhood: "Centro",
  city: "Campinas",
  state: "SP",
  postalCode: "13010-000",
};

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, { sku: "AUTO-1", title: "Vestido", stock: 9 });
  await setSupplierEmail(supplierEmail);
  const [store] = await database
    .insert(schema.storeConnections)
    .values({
      tenantId: tenants.first,
      marketplace: "mercado_livre",
      externalShopId: `AUTO-SHOP-${Date.now()}`,
      shopName: "Loja automática",
      accessTokenEnc: cipher.encrypt("ml-access-token"),
      refreshTokenEnc: cipher.encrypt("ml-refresh-token"),
      expiresAt: new Date(Date.now() + 3_600_000),
      status: "connected",
    })
    .returning();
  if (!store) throw new Error("loja de teste");
  storeId = store.id;
  const [shopeeStore] = await database
    .insert(schema.storeConnections)
    .values({
      tenantId: tenants.first,
      marketplace: "shopee",
      externalShopId: `AUTO-SHOPEE-${Date.now()}`,
      shopName: "Loja Shopee automática",
      accessTokenEnc: cipher.encrypt("shopee-access-token"),
      refreshTokenEnc: cipher.encrypt("shopee-refresh-token"),
      expiresAt: new Date(Date.now() + 3_600_000),
      status: "connected",
    })
    .returning();
  if (!shopeeStore) throw new Error("loja Shopee de teste");
  shopeeStoreId = shopeeStore.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

const readMercadoLivreParcel = vi.fn<AutoForwardDependencies["readMercadoLivreParcel"]>();
const readShopeeParcelStage = vi.fn<AutoForwardDependencies["readShopeeParcelStage"]>();
const sendEmail = vi.fn<(email: OutgoingEmail) => Promise<void>>();
beforeEach(() => {
  readMercadoLivreParcel.mockReset();
  readMercadoLivreParcel.mockResolvedValue({ stage: "waiting", address });
  readShopeeParcelStage.mockReset();
  readShopeeParcelStage.mockResolvedValue("waiting");
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
});

async function setSupplierEmail(contactEmail: string | null) {
  await database
    .update(schema.suppliers)
    .set({ contactEmail })
    .where(eq(schema.suppliers.id, catalog.supplierId));
}

function processor(enabled = true) {
  return createAutoForwardProcessor({
    database,
    cipher,
    readMercadoLivreParcel,
    readShopeeParcelStage,
    sendEmail,
    appUrl,
    enabled,
  });
}

function job(orderId: string, attemptsMade = 0) {
  return { data: { orderId }, attemptsMade, maxAttempts: 5 };
}

async function paidOrder(sale: { storeConnectionId?: string; shippingAddressEnc?: string } = {}) {
  const [order] = await database
    .insert(schema.orders)
    .values({
      tenantId: tenants.first,
      storeConnectionId: sale.storeConnectionId ?? storeId,
      shippingAddressEnc: sale.shippingAddressEnc ?? null,
      externalOrderId: `AUTO-${randomUUID()}`,
      status: "paid",
      totalCents: 9980,
      orderedAt: new Date(),
    })
    .returning();
  if (!order) throw new Error("pedido de teste");
  await database.insert(schema.orderItems).values({
    tenantId: tenants.first,
    orderId: order.id,
    supplierProductId: catalog.productId,
    title: "Vestido",
    quantity: 2,
    unitPriceCents: 4990,
    unitCostCents: 2000,
  });
  return order;
}

async function shipmentsOf(orderId: string) {
  return database
    .select()
    .from(schema.orderShipments)
    .where(eq(schema.orderShipments.orderId, orderId));
}

describe("order auto-forward", () => {
  it("uses the live Mercado Livre address even when one is stored and e-mails the supplier", async () => {
    const order = await paidOrder({
      shippingAddressEnc: sealShippingAddress(cipher, {
        ...address,
        recipient: "Endereço anterior",
      }),
    });
    expect(await processor()(job(order.id))).toBe("forwarded");

    expect(readMercadoLivreParcel).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "ml-access-token" }),
      order.externalOrderId,
    );
    const [shipment] = await shipmentsOf(order.id);
    expect(shipment?.address).toEqual(address);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [email] = sendEmail.mock.calls[0] ?? [];
    expect(email?.to).toBe(supplierEmail);
    expect(email?.text).toContain(`${appUrl}/fornecedor/pedido/`);
    expect(email?.text).not.toContain(address.street);
  });

  it("forwards a paid Shopee order to the address sent with the sale, without asking Shopee for it", async () => {
    const shopeeAddress = { ...address, recipient: "Comprador Shopee" };
    const order = await paidOrder({
      storeConnectionId: shopeeStoreId,
      shippingAddressEnc: sealShippingAddress(cipher, shopeeAddress),
    });

    const outcome = await processor()(job(order.id));

    expect(outcome).toBe("forwarded");
    expect(readMercadoLivreParcel).not.toHaveBeenCalled();
    const [shipment] = await shipmentsOf(order.id);
    expect(shipment?.address).toEqual(shopeeAddress);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("forwards a Shopee pickup-point order whose address came without a district", async () => {
    const pickupPoint = { ...address, neighborhood: "" };
    const order = await paidOrder({
      storeConnectionId: shopeeStoreId,
      shippingAddressEnc: sealShippingAddress(cipher, pickupPoint),
    });

    const outcome = await processor()(job(order.id));

    expect(outcome).toBe("forwarded");
    const [shipment] = await shipmentsOf(order.id);
    expect(shipment?.address).toEqual(pickupPoint);
  });

  it("leaves a Shopee order with the reseller when the address sent has no street", async () => {
    const order = await paidOrder({
      storeConnectionId: shopeeStoreId,
      shippingAddressEnc: sealShippingAddress(cipher, { ...address, street: "" }),
    });

    const outcome = await processor()(job(order.id));

    expect(outcome).toBe("no_address");
    expect(await shipmentsOf(order.id)).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("leaves a Shopee order with the reseller when no address came with the sale", async () => {
    const order = await paidOrder({ storeConnectionId: shopeeStoreId });

    const outcome = await processor()(job(order.id));

    expect(outcome).toBe("no_address");
    expect(await shipmentsOf(order.id)).toEqual([]);
  });

  it("does nothing while the flag is off", async () => {
    const order = await paidOrder();
    expect(await processor(false)(job(order.id))).toBe("disabled");
    expect(readMercadoLivreParcel).not.toHaveBeenCalled();
    expect(await shipmentsOf(order.id)).toEqual([]);
  });

  it("leaves the order with the reseller when the marketplace gives no address", async () => {
    const order = await paidOrder();
    readMercadoLivreParcel.mockResolvedValue({ stage: "waiting", address: null });
    expect(await processor()(job(order.id))).toBe("no_address");
    expect(await shipmentsOf(order.id)).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("leaves the order with the reseller when the supplier has no e-mail", async () => {
    const order = await paidOrder();
    await setSupplierEmail(null);
    try {
      expect(await processor()(job(order.id))).toBe("not_eligible");
      expect(readMercadoLivreParcel).not.toHaveBeenCalled();
    } finally {
      await setSupplierEmail(supplierEmail);
    }
  });

  it("forwards an order only once", async () => {
    const order = await paidOrder();
    expect(await processor()(job(order.id))).toBe("forwarded");
    expect(await processor()(job(order.id))).toBe("not_eligible");
    expect(await shipmentsOf(order.id)).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("tries again later while the marketplace has no parcel yet, then gives up", async () => {
    const order = await paidOrder();
    readMercadoLivreParcel.mockRejectedValue(
      marketplaceError("O Mercado Livre ainda não criou o envio deste pedido.", {
        retryable: false,
      }),
    );
    await expect(processor()(job(order.id, 0))).rejects.toThrow(/ainda não criou o envio/);
    expect(await processor()(job(order.id, 4))).toBe("gave_up");
    expect(await shipmentsOf(order.id)).toEqual([]);
  });

  it("names the account and store when it gives up, so the problem shows whose order it is", async () => {
    const warn = vi.spyOn(logger, "warn");
    try {
      const order = await paidOrder();
      readMercadoLivreParcel.mockRejectedValue(
        marketplaceError("O Mercado Livre ainda não criou o envio deste pedido.", {
          retryable: false,
        }),
      );

      await processor()(job(order.id, 4));

      expect(warn).toHaveBeenCalledWith(
        "order.auto_forward_gave_up",
        expect.objectContaining({ tenantId: tenants.first, storeConnectionId: storeId }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps the forward when the e-mail fails and says so in the history", async () => {
    const order = await paidOrder();
    sendEmail.mockRejectedValue(new Error("provider down"));
    expect(await processor()(job(order.id))).toBe("forwarded");
    const [shipment] = await shipmentsOf(order.id);
    if (!shipment) throw new Error("envio não criado");
    const events = await database
      .select({ note: schema.shipmentEvents.note })
      .from(schema.shipmentEvents)
      .where(eq(schema.shipmentEvents.shipmentId, shipment.id));
    expect(events.some((event) => isForwardEmailFailureNote(event.note))).toBe(true);
  });

  it("never writes the address, the e-mail or the link to the log", async () => {
    const info = vi.spyOn(logger, "info");
    const warn = vi.spyOn(logger, "warn");
    try {
      const order = await paidOrder();
      sendEmail.mockRejectedValueOnce(new Error("provider down"));
      await processor()(job(order.id));
      const logged = JSON.stringify([...info.mock.calls, ...warn.mock.calls]);
      expect(logged).not.toContain(address.street);
      expect(logged).not.toContain(supplierEmail);
      expect(logged).not.toContain("/fornecedor/pedido/");
    } finally {
      info.mockRestore();
      warn.mockRestore();
    }
  });
});

async function addOwnItem(orderId: string) {
  const own = await ensureSellerCatalog(database, tenants.first);
  const [product] = await database
    .insert(schema.supplierProducts)
    .values({
      supplierId: own.id,
      sku: randomUUID(),
      title: "Own auto-forward item",
      costCents: 1000,
      suggestedPriceCents: 3000,
      stock: 8,
      active: true,
      reviewStatus: "approved",
    })
    .returning();
  if (!product) throw new Error("Own product missing");
  await database.insert(schema.orderItems).values({
    tenantId: tenants.first,
    orderId,
    supplierProductId: product.id,
    title: product.title,
    quantity: 1,
    unitPriceCents: 3000,
    unitCostCents: 1000,
  });
  return own.id;
}

describe("own-product automatic preparation", () => {
  it("prepares own items without issuing a supplier link or sending email", async () => {
    const order = await paidOrder();
    await database.delete(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
    const ownSource = await addOwnItem(order.id);
    expect(await processor()(job(order.id))).toBe("forwarded");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await shipmentsOf(order.id)).toMatchObject([
      {
        supplierId: ownSource,
        status: "accepted",
        supplierTokenHash: null,
        supplierTokenExpiresAt: null,
      },
    ]);
    expect(await processor()(job(order.id))).toBe("not_eligible");
    expect(await shipmentsOf(order.id)).toHaveLength(1);
  });

  it("emails only the external supplier when automatically preparing a mixed order", async () => {
    const order = await paidOrder();
    const ownSource = await addOwnItem(order.id);
    expect(await processor()(job(order.id))).toBe("forwarded");
    const parcels = await shipmentsOf(order.id);
    expect(parcels).toHaveLength(2);
    expect(parcels.find((parcel) => parcel.supplierId === ownSource)).toMatchObject({
      status: "accepted",
      supplierTokenHash: null,
    });
    expect(
      parcels.find((parcel) => parcel.supplierId === catalog.supplierId)?.supplierTokenHash,
    ).toBeTruthy();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]?.[0].to).toBe(supplierEmail);
    expect(sendEmail.mock.calls[0]?.[0].text).not.toContain("Own auto-forward item");
  });
});
