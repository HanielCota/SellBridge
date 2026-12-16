import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { createDatabase } from "@sellbridge/database/client";
import { organization, orderItems, orders, storeConnections } from "@sellbridge/database/schema";
import { type MarketplaceShippingAddress, sealShippingAddress } from "@sellbridge/marketplaces";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { and, eq, inArray } from "drizzle-orm";
import { DEMO_USER, goToForwardStep, gotoHydrated, signIn, OPEN_ORDER_BUTTON } from "./helpers";
import { forwardableProduct } from "./catalog-fixtures";
import { requireEnvironmentVariable } from "./environment";

const database = createDatabase(requireEnvironmentVariable("DATABASE_URL"));
const cipher = createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"));
const completeExternalId = `E2E-ADDRESS-${randomUUID()}`;
const incompleteExternalId = `E2E-ADDRESS-${randomUUID()}`;
const address = {
  recipient: "Ana Souza",
  street: "Rua das Palmeiras",
  number: "120",
  complement: "Casa 2",
  neighborhood: "Jardim América",
  city: "Campinas",
  state: "SP",
  postalCode: "13010-000",
};
const createdOrderIds: string[] = [];

async function insertOrder(externalOrderId: string, shippingAddress: MarketplaceShippingAddress) {
  const [tenant] = await database
    .select()
    .from(organization)
    .where(eq(organization.slug, "ana-revendedora-demo"));
  if (!tenant) throw new Error("Seed demo missing");
  const [store] = await database
    .select()
    .from(storeConnections)
    .where(and(eq(storeConnections.tenantId, tenant.id), eq(storeConnections.manual, false)));
  const product = await forwardableProduct(database);
  if (!store || !product) throw new Error("Seed catalog missing");
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: tenant.id,
      storeConnectionId: store.id,
      externalOrderId,
      status: "paid",
      totalCents: 9900,
      buyerName: "Comprador",
      shippingAddressEnc: sealShippingAddress(cipher, shippingAddress),
      orderedAt: new Date(),
    })
    .returning();
  if (!order) throw new Error("Order missing");
  createdOrderIds.push(order.id);
  await database.insert(orderItems).values({
    tenantId: tenant.id,
    orderId: order.id,
    supplierProductId: product.id,
    title: product.title,
    quantity: 1,
    unitPriceCents: 9900,
    unitCostCents: product.costCents,
  });
}

async function openForwardDialog(page: Page, externalOrderId: string) {
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, `/pedidos?opQuery=${encodeURIComponent(externalOrderId)}`);
  const order = page.getByRole("listitem").filter({
    has: page.getByRole("link", { name: externalOrderId, exact: true }),
  });
  await order.getByRole("button", { name: OPEN_ORDER_BUTTON }).click();
  const dialog = page.getByRole("dialog", { name: "Pedido" });
  await expect(dialog.locator("#forward-form")).toBeVisible();
  return dialog;
}

test.beforeAll(async () => {
  await insertOrder(completeExternalId, address);
  await insertOrder(incompleteExternalId, { ...address, neighborhood: "" });
});

test.afterAll(async () => {
  if (createdOrderIds.length > 0)
    await database.delete(orders).where(inArray(orders.id, createdOrderIds));
  await database.$client.end();
});

test("opens the forward window filled with the address the marketplace sent", async ({ page }) => {
  const dialog = await openForwardDialog(page, completeExternalId);
  // The label is the fallback for orders that came without a complete address: its step is skipped.
  await expect(dialog.getByRole("heading", { name: "Destinatário", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Nome de quem recebe")).toHaveValue(address.recipient);
  await goToForwardStep(dialog, "Endereço");
  await expect(dialog.getByText(/^Endereço preenchido pelo pedido d/)).toBeVisible();
  await dialog.getByRole("button", { name: "Corrigir endereço" }).click();
  for (const [label, value] of Object.entries(EXPECTED_FIELDS))
    await expect(dialog.getByLabel(label, { exact: true })).toHaveValue(value);
  // The state is picked from the list, shown with its name.
  await expect(dialog.getByLabel("Estado", { exact: true })).toContainText(`(${address.state})`);
  // Still the reseller's to correct before forwarding.
  await dialog.getByLabel("Número", { exact: true }).fill("122");
  await expect(dialog.getByLabel("Número", { exact: true })).toHaveValue("122");
});

test("keeps the label reader when the marketplace address is incomplete", async ({ page }) => {
  const dialog = await openForwardDialog(page, incompleteExternalId);
  await expect(dialog.getByRole("heading", { name: "Etiqueta", exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Já tenho a etiqueta: enviar arquivo" }),
  ).toBeVisible();
  await goToForwardStep(dialog, "Endereço");
  await expect(dialog.getByText(/^Endereço preenchido pelo pedido d/)).toBeVisible();
  await expect(dialog.getByLabel("Rua", { exact: true })).toHaveValue(address.street);
  await expect(dialog.getByLabel("Bairro", { exact: true })).toHaveValue("");
});

test("keeps the forward dialog inside a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const dialog = await openForwardDialog(page, completeExternalId);
  await expect(dialog.getByRole("link", { name: "Abrir etiqueta de postagem" })).toBeVisible();

  const overflow = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);

  expect(overflow).toBeLessThanOrEqual(0);
});

test("fills the street, district and city from the typed CEP", async ({ page }) => {
  await page.route("https://viacep.com.br/ws/01310100/json/", async (route) => {
    await route.fulfill({
      json: {
        cep: "01310-100",
        logradouro: "Avenida Paulista",
        bairro: "Bela Vista",
        localidade: "São Paulo",
        uf: "SP",
        ibge: "3550308",
      },
    });
  });
  const dialog = await openForwardDialog(page, incompleteExternalId);
  await goToForwardStep(dialog, "Endereço");

  await dialog.getByLabel("CEP", { exact: true }).fill("01310100");

  await expect(dialog.getByLabel("CEP", { exact: true })).toHaveValue("01310-100");
  await expect(dialog.getByLabel("Rua", { exact: true })).toHaveValue("Avenida Paulista");
  await expect(dialog.getByLabel("Bairro", { exact: true })).toHaveValue("Bela Vista");
  await expect(dialog.getByLabel("Cidade", { exact: true })).toHaveValue("São Paulo");
  await expect(dialog.getByLabel("Estado", { exact: true })).toContainText("São Paulo (SP)");
  await expect(
    dialog.getByText("Endereço encontrado pelo CEP. Confira e complete o número."),
  ).toBeVisible();
});

test("shows each address problem under its own field", async ({ page }) => {
  const dialog = await openForwardDialog(page, incompleteExternalId);
  await goToForwardStep(dialog, "Endereço");
  await dialog.getByLabel("CEP", { exact: true }).fill("1301");

  await dialog.getByRole("button", { name: "Continuar", exact: true }).click();

  await expect(dialog.getByLabel("CEP", { exact: true })).toBeFocused();
  await expect(dialog.getByText("Informe o bairro")).toBeVisible();
  await expect(dialog.getByText("Informe os 8 números do CEP, como 01310-100")).toBeVisible();
});

const EXPECTED_FIELDS = {
  Rua: address.street,
  Número: address.number,
  "Complemento (opcional)": address.complement,
  Bairro: address.neighborhood,
  Cidade: address.city,
  CEP: address.postalCode,
};
