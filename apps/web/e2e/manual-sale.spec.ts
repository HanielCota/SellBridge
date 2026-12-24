import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
  ensureManualStore,
  recordManualOrder,
  upsertMarketplaceOrder,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import { member, orders, storeConnections, user } from "@sellbridge/database/schema";
import { formatCents } from "@sellbridge/shared/money";
import { estimatedManualSaleFeeCents } from "@sellbridge/shared/schemas";
import { eq, ilike } from "drizzle-orm";
import { forwardableProduct } from "./catalog-fixtures";
import { e2eDatabase } from "./database";
import {
  DEMO_USER,
  fillForwardAddress,
  gotoHydrated,
  labelContentMismatches,
  signIn,
  stubCepNotFound,
} from "./helpers";

const database = e2eDatabase();
const externalOrderId = `SHOPEE-E2E-${Date.now()}`;
let storeOrderId: string = randomUUID();
let mistakenOrderId: string = randomUUID();
const storeShopId = `manual-sale-e2e-${Date.now()}`;

test.beforeEach(async ({ page }) => {
  await stubCepNotFound(page);
});

// The demo's manual store stays: it is off every store list, and other runs may have sales on it.
test.afterAll(async () => {
  await database.delete(orders).where(eq(orders.externalOrderId, externalOrderId));
  await database.delete(orders).where(eq(orders.id, storeOrderId));
  await database.delete(orders).where(eq(orders.id, mistakenOrderId));
  await database.delete(storeConnections).where(eq(storeConnections.externalShopId, storeShopId));
  await database.$client.end();
});

test("registers a Shopee sale by hand and forwards it to the supplier with its label", async ({
  page,
}) => {
  const product = await forwardableProduct(database);
  if (product === undefined) {
    throw new Error("Seed catalog missing");
  }
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/pedidos");
  // While the page settles after signing in, the old and the new view can both be on screen.
  const manualSaleButton = page.getByRole("button", { name: "Registrar venda manual" });
  await expect(manualSaleButton).toHaveCount(1);
  await manualSaleButton.click();
  const dialog = page.getByRole("dialog", { name: "Registrar venda manual" });
  await expect(dialog.getByText("Etapa 1 de 3 · A venda")).toBeVisible();

  // A step only goes on once its own fields are right; the first one to fix gets the focus.
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByLabel("Número do pedido")).toBeFocused();
  await dialog.getByLabel("Número do pedido").fill(externalOrderId);
  await expect(
    dialog.getByText("Digite o número do pedido, como aparece na Shopee ou no TikTok Shop"),
  ).toBeHidden();
  await dialog.getByLabel("Nome do comprador").fill("Maria da Silva");
  await dialog.getByRole("button", { name: "Continuar" }).click();

  await expect(dialog.getByText("Etapa 2 de 3 · Produtos")).toBeVisible();
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByText("Adicione pelo menos um produto")).toBeVisible();
  await dialog.getByLabel("Buscar produto").fill(product.title);
  // Products can share a title (two suppliers, or two variants): the button names the code too.
  await page
    .getByRole("button", { name: `Adicionar ${product.title}, código ${product.sku}` })
    .click();
  // The button now shows "Adicionado", and its name says so too.
  expect(await labelContentMismatches(page)).toEqual([]);
  const item = page.getByRole("list", { name: "Produtos da venda" });
  await item.getByLabel("Quantidade").fill("2");
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByText("Etapa 3 de 3 · Conferir")).toBeVisible();
  // The fee comes from Shopee's table for the price, and the reseller corrects it from the order.
  const estimate = estimatedManualSaleFeeCents("shopee", [
    { quantity: 2, unitPriceCents: product.suggestedPriceCents },
  ]);
  const fee = dialog.getByLabel("Taxa da Shopee (R$)");
  await expect(fee).toHaveValue(formatCents(estimate).replace(/^R\$\s/, ""));
  await fee.fill("");
  await fee.pressSequentially("1234");
  await expect(fee).toHaveValue("12,34");
  await expect(page.getByRole("button", { name: "Usar o cálculo da tabela" })).toBeVisible();
  await dialog.getByRole("button", { name: "Registrar venda", exact: true }).click();

  await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}/);
  // No store has this sale's label: the reseller's file goes along with the order.
  const forwardForm = page.locator("#forward-form");
  await expect(forwardForm.getByText(/^Etapa 1 de 5$/)).toBeVisible();
  await expect(forwardForm.getByRole("heading", { name: "Etiqueta", exact: true })).toBeVisible();
  await forwardForm
    .getByLabel("Arquivo da etiqueta de envio")
    .setInputFiles(fileURLToPath(new URL("./fixtures/shipping-label.pdf", import.meta.url)));
  await expect(forwardForm.getByRole("button", { name: "Ver a etiqueta" })).toBeVisible();
  await fillForwardAddress(page.locator("body"), {
    Destinatário: "Maria da Silva",
    CEP: "01310-100",
    Rua: "Avenida Paulista",
    Número: "1000",
    Cidade: "São Paulo",
    Estado: "SP",
  });
  await expect(page.locator("#forward-form").getByText("CEP 01310-100")).toBeVisible();
  await page.getByRole("button", { name: "Enviar pedido ao fornecedor" }).click();
  await expect(page.getByLabel("Link do fornecedor").first()).toBeVisible();

  const [order] = await database
    .select({
      status: orders.status,
      totalCents: orders.totalCents,
      marketplaceFeeCents: orders.marketplaceFeeCents,
    })
    .from(orders)
    .where(eq(orders.externalOrderId, externalOrderId));
  expect(order).toEqual({
    status: "paid",
    totalCents: product.suggestedPriceCents * 2,
    marketplaceFeeCents: 1_234,
  });
});

async function demoTenantId(): Promise<string> {
  const [demo] = await database
    .select({ tenantId: member.organizationId })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(user.email, DEMO_USER.email));
  if (demo === undefined) {
    throw new Error("Demo account missing");
  }
  return demo.tenantId;
}

/** A sale the demo's own Shopee store already brought. */
async function saleFromConnectedStore(number: string): Promise<string> {
  const tenantId = await demoTenantId();
  const store = await upsertStoreConnection(database, {
    tenantId,
    marketplace: "shopee",
    externalShopId: storeShopId,
    shopName: "Loja Shopee de teste",
    accessTokenEnc: "e2e",
    refreshTokenEnc: "e2e",
    expiresAt: null,
  });
  const sale = await upsertMarketplaceOrder(database, tenantId, store.id, {
    externalOrderId: number,
    status: "paid",
    totalCents: 4_990,
    buyerName: "Maria da Silva",
    orderedAt: new Date(),
    items: [{ externalListingId: "e2e", title: "Bolsa", quantity: 1, unitPriceCents: 4_990 }],
  });
  return sale.orderId;
}

test("sends the reseller to the order when the store already brought the sale typed by hand", async ({
  page,
}) => {
  const number = `26122${Date.now()}US`;
  storeOrderId = await saleFromConnectedStore(number);
  const product = await forwardableProduct(database);
  if (product === undefined) {
    throw new Error("Seed catalog missing");
  }
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/pedidos");
  await page.getByRole("button", { name: "Registrar venda manual" }).click();
  const dialog = page.getByRole("dialog", { name: "Registrar venda manual" });
  await dialog.getByLabel("Número do pedido").fill(`#${number.toLowerCase()}`);
  await dialog.getByLabel("Nome do comprador").fill("Maria da Silva");
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await dialog.getByLabel("Buscar produto").fill(product.title);
  await dialog
    .getByRole("button", { name: `Adicionar ${product.title}, código ${product.sku}` })
    .click();
  await dialog.getByRole("button", { name: "Continuar" }).click();

  await dialog.getByRole("button", { name: "Registrar venda", exact: true }).click();

  await expect(dialog.getByText("Etapa 1 de 3 · A venda")).toBeVisible();
  await expect(dialog.getByLabel("Número do pedido")).toBeFocused();
  await expect(dialog.getByText("Esta venda já chegou sozinha da sua loja")).toBeVisible();
  await dialog.getByRole("link", { name: "Abrir este pedido" }).click();
  await expect(page).toHaveURL(new RegExp(`/pedidos/${storeOrderId}`));
  await expect(dialog).toBeHidden();
  const sales = await database
    .select({ id: orders.id })
    .from(orders)
    .where(ilike(orders.externalOrderId, `%${number}`));
  expect(sales).toEqual([{ id: storeOrderId }]);
});

async function saleTypedByMistake(number: string): Promise<string> {
  const product = await forwardableProduct(database);
  if (product === undefined) {
    throw new Error("Seed catalog missing");
  }
  const tenantId = await demoTenantId();
  const manualStoreId = await ensureManualStore(database, tenantId, "shopee");
  const sale = await recordManualOrder(database, tenantId, manualStoreId, {
    externalOrderId: number,
    buyerName: "Maria da Silva",
    orderedAt: new Date(),
    marketplaceFeeCents: 0,
    items: [
      {
        supplierProductId: product.id,
        title: product.title,
        quantity: 1,
        unitPriceCents: product.suggestedPriceCents,
        costCents: product.costCents,
      },
    ],
  });
  return sale.orderId;
}

test("cancels a sale typed by mistake from its own page", async ({ page }) => {
  mistakenOrderId = await saleTypedByMistake(`26123${Date.now()}US`);
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, `/pedidos/${mistakenOrderId}`);
  const open = page.getByRole("button", { name: "Cancelar venda" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Cancelar esta venda?" });
  await expect(dialog.getByText("a venda de lá continua como está")).toBeVisible();
  await dialog.getByRole("button", { name: "Voltar" }).click();
  await expect(dialog).toBeHidden();
  await open.click();

  await dialog.getByRole("button", { name: "Cancelar venda" }).click();

  await expect(page.getByText("Venda cancelada", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(open).toBeHidden();
  const [order] = await database
    .select({ status: orders.status })
    .from(orders)
    .where(eq(orders.id, mistakenOrderId));
  expect(order?.status).toBe("cancelled");
});

test("fits a phone screen without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, DEMO_USER);

  await gotoHydrated(page, "/pedidos");
  await page.getByRole("button", { name: "Registrar venda manual" }).click();
  const dialog = page.getByRole("dialog", { name: "Registrar venda manual" });
  await dialog.getByLabel("Número do pedido").fill("SHOPEE-PHONE");
  await dialog.getByLabel("Nome do comprador").fill("Maria da Silva");
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByRole("list", { name: "Produtos encontrados" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Continuar" })).toBeInViewport();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
