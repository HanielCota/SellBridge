import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  createListingWithTargets,
  markTargetPublished,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import {
  listingTargets,
  listings,
  member,
  organization,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { testStoreInput } from "../../../packages/database/src/testing/fixtures";
import { e2eDatabase } from "./database";
import { SIGN_UP_PASSWORD, gotoHydrated, signIn, signUp, signUpAsSupplier } from "./helpers";
import { giveTestBrand } from "./supplier-accounts";

/*
 * A supplier raises a cost that the reseller's price still covers, but not with the fees on top:
 * the supplier is asked first, and once it is saved the listing stops selling and says why.
 */
// The reseller sees what the supplier's save did, so the two run in order.
test.describe.configure({ mode: "serial" });

const database = e2eDatabase();
const stamp = Date.now();
const productTitle = `Bolsa tiracolo prejuízo ${stamp}`;
const SAVE_TIMEOUT = 15_000;
let supplierId = "";
let productId = "";
let tenantId = "";
let targetId = "";
let customerEmail = "";
let supplierEmail = "";

test.beforeAll(async ({ browser }) => {
  const customer = await browser.newPage();
  customerEmail = await signUp(customer, "Cost Rise Loss Customer");
  await customer.close();
  const supplierPage = await browser.newPage();
  supplierEmail = await signUpAsSupplier(supplierPage, "Ateliê Prejuízo");
  await supplierPage.close();
  supplierId = await giveTestBrand(database, supplierEmail, `Ateliê Prejuízo ${stamp}`);
  const [seller] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, customerEmail))
    .limit(1);
  if (seller === undefined) throw new Error("Customer tenant was not created");
  tenantId = seller.tenantId;
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `PRJ-${stamp}`,
      title: productTitle,
      costCents: 9500,
      suggestedPriceCents: 21990,
      stock: 8,
    })
    .returning();
  if (!product) throw new Error("produto não criado");
  productId = product.id;
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, randomUUID()),
    supplierId,
  });
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: productId, title: productTitle, description: "Bolsa", priceCents: 21990 },
    [store.id],
  );
  targetId = created.targetIds[0] ?? "";
  if (targetId === "") throw new Error("destino não criado");
  await markTargetPublished(database, targetId, {
    externalId: `E2E-PRJ-${stamp}`,
    externalUrl: null,
  });
});

test.afterAll(async () => {
  if (productId) await database.delete(listings).where(eq(listings.supplierProductId, productId));
  if (tenantId) await database.delete(organization).where(eq(organization.id, tenantId));
  if (supplierId) await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  for (const email of [customerEmail, supplierEmail]) {
    if (email) await database.delete(user).where(eq(user.email, email));
  }
  await database.$client.end();
});

async function storedCost(): Promise<number | undefined> {
  const [row] = await database
    .select({ costCents: supplierProducts.costCents })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, productId));
  return row?.costCents;
}

async function targetState() {
  const [row] = await database
    .select({ status: listingTargets.status, pauseReason: listingTargets.pauseReason })
    .from(listingTargets)
    .where(eq(listingTargets.id, targetId));
  return row;
}

test("um custo que deixa o anúncio no prejuízo é confirmado pelo fornecedor e pausa o anúncio", async ({
  page,
}) => {
  await signIn(page, { email: supplierEmail, password: SIGN_UP_PASSWORD });
  await gotoHydrated(page, `/fornecedor/painel/produtos?product=${productId}`);
  await page.getByRole("button", { name: /2\..*Dados do produto/ }).click();
  const cost = page.getByLabel("Custo (R$)");
  await cost.fill("200,00");

  const question = page.getByRole("dialog", { name: "1 anúncio passa a dar prejuízo" });
  await expect(question).toBeVisible({ timeout: SAVE_TIMEOUT });
  await expect(question).toContainText("Ele para de vender até a revendedora ajustar o preço");
  expect(await storedCost()).toBe(9500);

  // Going back puts the old cost in the field and saves nothing.
  await question.getByRole("button", { name: /^Voltar para R\$\s95,00$/ }).click();
  await expect(question).toBeHidden();
  await expect(cost).toHaveValue("95,00");
  expect(await storedCost()).toBe(9500);
  expect(await targetState()).toMatchObject({ status: "published" });

  await cost.fill("200,00");
  await page
    .getByRole("dialog", { name: "1 anúncio passa a dar prejuízo" })
    .getByRole("button", { name: /^Salvar R\$\s200,00$/ })
    .click();
  await expect.poll(storedCost, { timeout: SAVE_TIMEOUT }).toBe(20000);
  // The pause runs right after the cost commits, in the same save: wait for it, not the commit.
  await expect
    .poll(targetState, { timeout: SAVE_TIMEOUT })
    .toEqual({ status: "paused", pauseReason: "price_below_floor" });
});

test("a revendedora vê o anúncio dando prejuízo e o aviso no sino", async ({ page }) => {
  await signIn(page, { email: customerEmail, password: SIGN_UP_PASSWORD });
  await gotoHydrated(page, `/publicacoes?query=${encodeURIComponent(productTitle)}`);
  const card = page
    .locator("article")
    .filter({ has: page.getByText(productTitle, { exact: true }) })
    .first();
  await expect(card.getByText("Dando prejuízo")).toBeVisible();

  await page.getByRole("button", { name: /^Notificações/ }).click();
  await expect(page.getByText(`Anúncio pausado: ${productTitle}`)).toBeVisible();
  await expect(page.getByText("Dá prejuízo com o custo novo. Ajuste o preço.")).toBeVisible();
  await page.keyboard.press("Escape");

  await card.getByRole("button", { name: "Ajustar preço" }).click();
  await expect(page.getByRole("dialog", { name: "Editar preço" })).toBeVisible();
});
