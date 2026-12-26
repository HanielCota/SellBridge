import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  orderItems,
  orders,
  orderShipments,
  organization,
  storeConnections,
  supplierProducts,
} from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import {
  DEMO_USER,
  fillForwardAddress,
  goToForwardStep,
  gotoHydrated,
  signIn,
  stubCepNotFound,
} from "./helpers";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

const database = e2eDatabase();
const accounts = supplierAccounts(database);
const LABEL_INPUT = "Arquivo da etiqueta de envio";
const labelFixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const externalOrderId = `E2E-ETIQUETA-${randomUUID().slice(0, 8)}`;
let storeId = "";

test.afterAll(async () => {
  // The order goes first: its parcel holds the supplier in place.
  await database.delete(orders).where(eq(orders.externalOrderId, externalOrderId));
  if (storeId !== "") {
    await database.delete(storeConnections).where(eq(storeConnections.id, storeId));
  }
  await accounts.removeAll();
  await database.$client.end();
});

/** A sale the reseller typed by hand, with one product of the supplier. */
async function typedSale(supplierId: string): Promise<string> {
  const [tenant] = await database
    .select()
    .from(organization)
    .where(eq(organization.slug, "ana-revendedora-demo"));
  if (!tenant) throw new Error("Seed demo missing");
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId: tenant.id,
      marketplace: "shopee",
      externalShopId: `manual-label-${randomUUID()}`,
      shopName: "Vendas digitadas E2E",
      accessTokenEnc: "e2e",
      refreshTokenEnc: "e2e",
      manual: true,
    })
    .returning({ id: storeConnections.id });
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `ETQ-${randomUUID().slice(0, 8)}`,
      title: "Blusa etiqueta",
      costCents: 4_000,
      suggestedPriceCents: 9_900,
      stock: 3,
      reviewStatus: "approved",
    })
    .returning({ id: supplierProducts.id });
  if (!store || !product) throw new Error("Test sale missing");
  storeId = store.id;
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenant.id,
      storeConnectionId: store.id,
      externalOrderId,
      status: "paid",
      totalCents: 9_900,
      buyerName: "Maria da Silva",
      orderedAt: new Date(),
    })
    .returning({ id: orders.id });
  if (!order) throw new Error("Order missing");
  await database.insert(orderItems).values({
    tenantId: tenant.id,
    orderId: order.id,
    supplierProductId: product.id,
    title: "Blusa etiqueta",
    quantity: 1,
    unitPriceCents: 9_900,
    unitCostCents: 4_000,
  });
  return order.id;
}

async function openSupplierOrder(page: Page) {
  await gotoHydrated(page, `/fornecedor/painel/pedidos?query=${externalOrderId}`);
  await page
    .getByRole("button", { name: `Pedido ${externalOrderId}` })
    .filter({ visible: true })
    .click();
  return page.getByRole("dialog");
}

async function resellerAt(browser: Browser, orderId: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await stubCepNotFound(page);
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, `/pedidos/${orderId}`);
  return page;
}

/** Forwards the sale: refused without the label, then with it. */
async function forwardWithLabel(page: Page) {
  const form = page.locator("#forward-form");
  await goToForwardStep(page.locator("body"), "Etiqueta");
  await form.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("etiqueta");
  await expect(form.getByRole("heading", { name: "Etiqueta", exact: true })).toBeVisible();
  await form.getByLabel(LABEL_INPUT).setInputFiles(labelFixture("shipping-label.pdf"));
  await expect(form.getByRole("button", { name: "Ver a etiqueta" })).toBeVisible();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await fillForwardAddress(page.locator("body"), {
    Destinatário: "Maria da Silva",
    CEP: "01310-100",
    Rua: "Avenida Paulista",
    Número: "1000",
    Cidade: "São Paulo",
    Estado: "SP",
  });
  await expect(form.getByText("shipping-label.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Enviar pedido ao fornecedor" }).click();
}

test("the label the reseller sends reaches the supplier, who prints it and hears of a new one", async ({
  page,
  browser,
}) => {
  // Two accounts sign in, each on a page the site may still be building.
  test.slow();
  const email = await accounts.signUp(page, "Ateliê Etiqueta E2E");
  const supplierId = await giveTestBrand(database, email, "Ateliê Etiqueta E2E");
  const orderId = await typedSale(supplierId);
  const reseller = await resellerAt(browser, orderId);

  await forwardWithLabel(reseller);
  const card = reseller.getByRole("region", { name: "Etiqueta", exact: true });
  await expect(card.getByText("Etiqueta enviada ao fornecedor")).toBeVisible();
  await expect(card.getByText(/ainda não imprimiu/)).toBeVisible();

  const dialog = await openSupplierOrder(page);
  await expect(dialog.getByText("Peça a etiqueta ao revendedor")).toHaveCount(0);
  const [printed] = await Promise.all([
    page
      .context()
      .waitForEvent("response", (response) =>
        new URL(response.url()).pathname.endsWith(`/${orderId}/etiqueta`),
      ),
    dialog.getByRole("button", { name: "Imprimir etiqueta de envio" }).click(),
  ]);
  expect(printed.status()).toBe(200);
  expect(printed.headers()["content-type"]).toContain("application/pdf");
  await expect(dialog.getByRole("button", { name: "Reimprimir etiqueta de envio" })).toBeVisible();

  await gotoHydrated(reseller, `/pedidos/${orderId}`);
  await expect(card.getByText(/já imprimiu/)).toBeVisible();
  await card.getByLabel(LABEL_INPUT).setInputFiles(labelFixture("shipping-label-photo.jpg"));
  await expect(card.getByText(/recebe um aviso para imprimir a nova/)).toBeVisible();
  await card.getByRole("button", { name: "Enviar ao fornecedor" }).click();
  await expect(card.getByText(/ainda não imprimiu/)).toBeVisible();

  const again = await openSupplierOrder(page);
  await expect(again.getByText("O revendedor trocou a etiqueta")).toBeVisible();
  await expect(again.getByRole("button", { name: "Imprimir etiqueta de envio" })).toBeVisible();

  // Accepted, it joins the one-click print of the list.
  await database
    .update(orderShipments)
    .set({ status: "accepted" })
    .where(eq(orderShipments.orderId, orderId));
  await gotoHydrated(page, `/fornecedor/painel/pedidos?query=${externalOrderId}`);
  await page
    .getByRole("checkbox", { name: new RegExp(externalOrderId) })
    .filter({ visible: true })
    .check();
  await page.getByRole("button", { name: "Imprimir etiquetas (1)" }).click();
  const printDialog = page.getByRole("dialog", { name: "Imprimir 1 etiqueta" });
  await expect(printDialog.getByText(/pronto para envio/)).toHaveCount(0);
  await printDialog.getByRole("button", { name: "Imprimir 1 etiqueta" }).click();
  await expect
    .poll(async () => {
      const [parcel] = await database
        .select({ prints: orderShipments.labelPrintCount })
        .from(orderShipments)
        .where(eq(orderShipments.orderId, orderId));
      return parcel?.prints;
    })
    .toBe(1);

  // The parcel leaves: the reseller can see the label, not change it.
  await database
    .update(orderShipments)
    .set({ status: "shipped" })
    .where(eq(orderShipments.orderId, orderId));
  await gotoHydrated(reseller, `/pedidos/${orderId}`);
  await expect(card.getByText("Etiqueta enviada ao fornecedor")).toBeVisible();
  await expect(card.getByRole("button", { name: "Trocar a etiqueta" })).toHaveCount(0);
  await reseller.context().close();
});
