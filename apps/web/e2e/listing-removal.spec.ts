import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import {
  createListingWithTargets,
  markTargetFailed,
  markTargetPublished,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import {
  listings,
  listingTargets,
  member,
  orderItems,
  orders,
  storeConnections,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { MOCK_END_LISTING_REFUSED } from "@sellbridge/marketplaces/testing";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { eq, inArray } from "drizzle-orm";
import { testStoreInput } from "../../../packages/database/src/testing/fixtures";
import { e2eDatabase } from "./database";
import { requireEnvironmentVariable } from "./environment";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

const database = e2eDatabase();
const stamp = randomUUID().slice(0, 8);
const STORE_NAME = `Loja Exclusão ${stamp}`;
const TITLES = {
  live: `Vestido no ar E2E ${stamp}`,
  paused: `Saia pausada E2E ${stamp}`,
  manual: `Regata manual E2E ${stamp}`,
  failed: `Blusa com erro E2E ${stamp}`,
  undone: `Calça desfeita E2E ${stamp}`,
  refused: `Bolsa recusada E2E ${stamp} [exclusao recusada]`,
  sold: `Sandália vendida E2E ${stamp}`,
};
/** The job ends the ad once the 10-second undo window is over, then the worker picks it up. */
const REMOVAL_TIMEOUT_IN_MS = 45_000;

let supplierId = "";
let storeId = "";
let manualStoreId = "";
const productIds: string[] = [];

async function demoTenant(): Promise<string> {
  const [account] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, DEMO_USER.email))
    .limit(1);
  if (account === undefined) {
    throw new Error(`Conta de teste sem perfil: ${DEMO_USER.email}`);
  }
  return account.tenantId;
}

async function testStore(
  tenantId: string,
  marketplace: "mercado_livre" | "tiktok_shop",
): Promise<string> {
  const cipher = createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"));
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `removal-e2e-${marketplace}-${stamp}`),
    shopName: marketplace === "tiktok_shop" ? `Loja TikTok ${stamp}` : STORE_NAME,
    marketplace,
    accessTokenEnc: cipher.encrypt("mock-access-token"),
    refreshTokenEnc: cipher.encrypt("mock-refresh-token"),
    supplierId,
  });
  return store.id;
}

type Setup = "live" | "paused" | "failed";

async function listingOnStore(tenantId: string, title: string, setup: Setup, shopId = storeId) {
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `DEL-E2E-${randomUUID().slice(0, 8)}`,
      title,
      costCents: 2000,
      suggestedPriceCents: 4990,
      stock: 30,
    })
    .returning();
  if (product === undefined) {
    throw new Error("produto de teste não criado");
  }
  productIds.push(product.id);
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: product.id, title, description: "Produto de teste", priceCents: 4990 },
    [shopId],
  );
  const [targetId] = created.targetIds;
  if (targetId === undefined) {
    throw new Error("publicação de teste sem loja");
  }
  if (setup === "failed") {
    await markTargetFailed(database, targetId, "A loja recusou a foto.", { final: true });
    return { productId: product.id, targetId };
  }
  await markTargetPublished(database, targetId, {
    externalId: `MLB${randomUUID().slice(0, 8)}`,
    externalUrl: null,
  });
  if (setup === "paused") {
    await database
      .update(listingTargets)
      .set({ status: "paused" })
      .where(eq(listingTargets.id, targetId));
  }
  return { productId: product.id, targetId };
}

async function soldOnce(tenantId: string, listing: { productId: string; targetId: string }) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId,
      storeConnectionId: storeId,
      externalOrderId: `DEL-E2E-${stamp}`,
      status: "paid",
      totalCents: 4990,
      orderedAt: new Date(),
      paidAt: new Date(),
    })
    .returning();
  if (order === undefined) {
    throw new Error("pedido de teste não criado");
  }
  await database.insert(orderItems).values({
    tenantId,
    orderId: order.id,
    listingTargetId: listing.targetId,
    supplierProductId: listing.productId,
    title: TITLES.sold,
    quantity: 1,
    unitPriceCents: 4990,
    unitCostCents: 2000,
  });
}

async function listingExists(title: string): Promise<boolean> {
  const found = await database
    .select({ id: listings.id })
    .from(listings)
    .where(eq(listings.title, title));
  return found.length > 0;
}

async function openListings(page: Page, query: string) {
  await gotoHydrated(page, `/publicacoes?query=${encodeURIComponent(query)}`);
}

async function deleteFromMenu(page: Page, title: string) {
  const card = page.getByRole("article", { name: title });
  await card.getByRole("button", { name: new RegExp(`^Ações de ${escapeRegExp(title)}`) }).click();
  await page.getByRole("menuitem", { name: "Excluir publicação" }).click();
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

test.beforeAll(async () => {
  const tenantId = await demoTenant();
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Fornecedor exclusão E2E ${stamp}`, niche: "Moda", state: "SP", city: "Teste" })
    .returning();
  if (supplier === undefined) {
    throw new Error("fornecedor de teste não criado");
  }
  supplierId = supplier.id;
  storeId = await testStore(tenantId, "mercado_livre");
  manualStoreId = await testStore(tenantId, "tiktok_shop");
  await listingOnStore(tenantId, TITLES.manual, "live", manualStoreId);
  await listingOnStore(tenantId, TITLES.live, "live");
  await listingOnStore(tenantId, TITLES.paused, "paused");
  await listingOnStore(tenantId, TITLES.failed, "failed");
  await listingOnStore(tenantId, TITLES.undone, "live");
  await listingOnStore(tenantId, TITLES.refused, "live");
  await soldOnce(tenantId, await listingOnStore(tenantId, TITLES.sold, "live"));
});

test.afterAll(async () => {
  await database.delete(orders).where(eq(orders.storeConnectionId, storeId));
  await database.delete(listings).where(inArray(listings.supplierProductId, productIds));
  await database
    .delete(storeConnections)
    .where(inArray(storeConnections.id, [storeId, manualStoreId]));
  await database.delete(supplierProducts).where(inArray(supplierProducts.id, productIds));
  await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  await database.$client.end();
});

test.beforeEach(async ({ page }) => {
  await signIn(page, DEMO_USER);
});

test("deletes a live listing from its menu and it leaves the store", async ({ page }) => {
  test.setTimeout(90_000);
  await openListings(page, TITLES.live);

  await deleteFromMenu(page, TITLES.live);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Sai do ar no Mercado Livre e não volta.")).toBeVisible();
  await dialog.getByRole("button", { name: "Excluir 1 publicação" }).click();

  await expect(page.getByText("Excluindo 1 publicação…")).toBeVisible();
  const card = page.getByRole("article", { name: TITLES.live });
  await expect(card.getByText("Excluindo da loja")).toBeVisible();
  await expect
    .poll(async () => listingExists(TITLES.live), { timeout: REMOVAL_TIMEOUT_IN_MS })
    .toBe(false);
});

test("deletes eligible listings together while keeping the live TikTok listing", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openListings(page, `E2E ${stamp}`);

  await page.getByRole("checkbox", { name: `Selecionar ${TITLES.paused}` }).check();
  await page.getByRole("checkbox", { name: `Selecionar ${TITLES.failed}` }).check();
  await page.getByRole("checkbox", { name: `Selecionar ${TITLES.manual}` }).check();
  await page.getByRole("button", { name: "Excluir 3 produtos" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/1 publicação fica de fora.*TikTok Shop/)).toBeVisible();
  await expect(dialog.getByText(TITLES.manual)).toHaveCount(0);
  await expect(dialog.getByText(TITLES.paused)).toBeVisible();
  await expect(dialog.getByText(TITLES.failed)).toBeVisible();
  await dialog.getByRole("button", { name: "Excluir 2 publicações" }).click();

  await expect(page.getByText("Excluindo 2 publicações…")).toBeVisible();
  await expect
    .poll(
      async () => (await listingExists(TITLES.paused)) || (await listingExists(TITLES.failed)),
      {
        timeout: REMOVAL_TIMEOUT_IN_MS,
      },
    )
    .toBe(false);
  expect(await listingExists(TITLES.manual)).toBe(true);
});

test("keeps the listing when the reseller undoes the deletion", async ({ page }) => {
  test.setTimeout(90_000);
  await openListings(page, TITLES.undone);

  await deleteFromMenu(page, TITLES.undone);
  await page.getByRole("dialog").getByRole("button", { name: "Excluir 1 publicação" }).click();
  await page.getByRole("button", { name: "Desfazer" }).click();

  const card = page.getByRole("article", { name: TITLES.undone });
  await expect(card.getByText("Excluindo da loja")).toBeHidden();
  await page.waitForTimeout(20_000);
  expect(await listingExists(TITLES.undone)).toBe(true);
});

test("keeps a listing the store refuses to delete paused, with the store's reason", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openListings(page, `Bolsa recusada E2E ${stamp}`);

  await deleteFromMenu(page, TITLES.refused);
  await page.getByRole("dialog").getByRole("button", { name: "Excluir 1 publicação" }).click();

  const card = page.getByRole("article", { name: TITLES.refused });
  await expect(card.getByText(`Não foi excluída: ${MOCK_END_LISTING_REFUSED}`)).toBeVisible({
    timeout: REMOVAL_TIMEOUT_IN_MS,
  });
  expect(await listingExists(TITLES.refused)).toBe(true);
});

test("refuses to delete a listing whose sale the buyer has not received", async ({ page }) => {
  await openListings(page, TITLES.sold);

  await deleteFromMenu(page, TITLES.sold);
  await page.getByRole("dialog").getByRole("button", { name: "Excluir 1 publicação" }).click();

  await expect(page.getByText(`Não excluída: ${TITLES.sold}`)).toBeVisible();
  await expect(
    page.getByText("Esta publicação tem venda que o comprador ainda não recebeu."),
  ).toBeVisible();
  expect(await listingExists(TITLES.sold)).toBe(true);
});
