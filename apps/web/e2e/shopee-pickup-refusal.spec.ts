import { randomInt, randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  member,
  orderItems,
  orders,
  orderShipments,
  organization,
  storeConnections,
  storePickupAddressChecks,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { suggestedTaxDefaults } from "@sellbridge/shared/supplier-fiscal";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { completeOnboarding, gotoHydrated, signUp } from "./helpers";
import { tokenCipher } from "./marketplaces.server";
import {
  E2E_SHOPEE_MISTYPED_SHOP_ID,
  E2E_SHOPEE_ORDER_PREFIX,
  E2E_SHOPEE_SUPPLIER_ADDRESS,
} from "./shopee.fixture";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

/*
 * The supplier asks for a Shopee label of a shop where the reseller typed the supplier's address
 * with the wrong number. The supplier is sent to the reseller, and the reseller finds in Lojas
 * what to correct.
 */
const database = e2eDatabase();
const accounts = supplierAccounts(database);
const RUN = randomUUID().slice(0, 6);
const SHOP_NAME = `Loja Recusa ${RUN}`;
const DAY_MILLISECONDS = 86_400_000;
const tenantIds: string[] = [];

test.afterAll(async () => {
  for (const tenantId of tenantIds) {
    await database.delete(orders).where(eq(orders.tenantId, tenantId));
    await database.delete(storeConnections).where(eq(storeConnections.tenantId, tenantId));
    await database.delete(organization).where(eq(organization.id, tenantId));
  }
  await accounts.removeAll();
  await database.$client.end();
});

async function supplierWithProduct(page: Page) {
  const name = `Ateliê Recusa ${RUN}`;
  const supplierId = await giveTestBrand(database, await accounts.signUp(page, name), name);
  await database
    .update(suppliers)
    .set({
      fiscalProfile: {
        cnpj: "11.222.333/0001-81",
        legalName: "Ateliê Divinópolis Confecções Ltda",
        stateRegistration: "062.307.904/0081",
        regime: "simples",
        address: E2E_SHOPEE_SUPPLIER_ADDRESS,
        defaults: suggestedTaxDefaults("simples"),
      },
    })
    .where(eq(suppliers.id, supplierId));
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `REC-${RUN}`,
      title: "Vestido midi",
      costCents: 4_000,
      suggestedPriceCents: 8_990,
      stock: 5,
    })
    .returning({ id: supplierProducts.id });
  if (product === undefined) throw new Error("Product missing");
  return { supplierId, productId: product.id };
}

/** A reseller, signed in, whose Shopee shop sells the supplier. */
async function resellerWithStore(browser: Browser, supplierId: string) {
  const page = await (await browser.newContext()).newPage();
  const email = await signUp(page, `Revendedora Recusa ${RUN}`);
  await completeOnboarding(page);
  const [seller] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (seller === undefined) throw new Error("Reseller missing");
  tenantIds.push(seller.tenantId);
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId: seller.tenantId,
      marketplace: "shopee",
      externalShopId: E2E_SHOPEE_MISTYPED_SHOP_ID,
      shopName: SHOP_NAME,
      accessTokenEnc: tokenCipher.encrypt("e2e-shopee-token"),
    })
    .returning({ id: storeConnections.id });
  if (store === undefined) throw new Error("Store missing");
  await database.insert(storeSuppliers).values({ storeConnectionId: store.id, supplierId });
  return { page, tenantId: seller.tenantId, storeId: store.id };
}

async function insertSale(place: {
  tenantId: string;
  storeId: string;
  supplierId: string;
  productId: string;
}): Promise<string> {
  const externalOrderId = `${E2E_SHOPEE_ORDER_PREFIX}${randomInt(10_000_000, 90_000_000)}`;
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: place.tenantId,
      storeConnectionId: place.storeId,
      externalOrderId,
      status: "paid",
      totalCents: 8_990,
      buyerName: "Ana Recusa",
      orderedAt: new Date(),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error("Order missing");
  const [item] = await database
    .insert(orderItems)
    .values({
      tenantId: place.tenantId,
      orderId: order.id,
      supplierProductId: place.productId,
      title: "Vestido midi",
      quantity: 1,
      unitPriceCents: 8_990,
      unitCostCents: 4_000,
    })
    .returning({ id: orderItems.id });
  if (item === undefined) throw new Error("Order item missing");
  await database.insert(orderShipments).values({
    tenantId: place.tenantId,
    orderId: order.id,
    supplierId: place.supplierId,
    status: "ready",
    dispatchDeadlineAt: new Date(Date.now() + 3 * DAY_MILLISECONDS),
    address: {
      recipient: "Ana Recusa",
      street: "Rua das Palmeiras",
      number: "20",
      complement: "",
      neighborhood: "Centro",
      city: "Santos",
      state: "SP",
      postalCode: "11010-000",
    },
    items: [{ orderItemId: item.id, title: "Vestido midi", sku: "REC", quantity: 1 }],
  });
  return externalOrderId;
}

async function askForLabel(page: Page, orderNumber: string): Promise<Page> {
  await gotoHydrated(page, `/fornecedor/painel/pedidos?query=${orderNumber}`);
  await page
    .getByRole("button", { name: `Pedido ${orderNumber}` })
    .filter({ visible: true })
    .click();
  const popup = page.waitForEvent("popup");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Imprimir etiqueta do marketplace" })
    .click();
  return popup;
}

/** A click right after a check reuses its verdict: the refusal is made a minute old. */
async function ageLastCheck(storeId: string): Promise<void> {
  await database
    .update(storePickupAddressChecks)
    .set({ checkedAt: new Date(Date.now() - 60_000) })
    .where(eq(storePickupAddressChecks.storeConnectionId, storeId));
}

test("a etiqueta recusada pelo endereço avisa o revendedor, que vê em Lojas o que acertar", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const supplier = await supplierWithProduct(page);
  const reseller = await resellerWithStore(browser, supplier.supplierId);
  const orderNumber = await insertSale({ ...supplier, ...reseller });

  const labelTab = await askForLabel(page, orderNumber);

  await expect(
    labelTab.getByText("Peça ao revendedor para cadastrar este endereço", { exact: false }),
  ).toBeVisible();
  await gotoHydrated(reseller.page, "/lojas");
  const notice = reseller.page.getByRole("region", {
    name: `Endereço de coleta e devolução de ${SHOP_NAME}`,
  });
  await expect(notice.getByText("Falta um passo na Shopee")).toBeVisible();

  await ageLastCheck(reseller.storeId);
  await notice.getByRole("button", { name: "Já cadastrei" }).click();

  await expect(notice.getByText("falta acertar o número", { exact: false })).toBeVisible();
});
