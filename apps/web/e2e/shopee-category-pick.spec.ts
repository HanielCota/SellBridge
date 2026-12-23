import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  listings,
  listingTargets,
  member,
  shopeeProductCategories,
  storeConnections,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { SHOPEE_NO_CATEGORY_REFUSAL } from "@sellbridge/shared/shopee-attributes";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { and, eq, gt, inArray } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { requireEnvironmentVariable } from "./environment";
import {
  completeOnboarding,
  continueToPrice,
  continueToText,
  gotoHydrated,
  signUp,
  waitForListingAi,
} from "./helpers";
import { E2E_SHOPEE_NO_CATEGORY_WORD } from "./shopee.fixture";

const database = e2eDatabase();
const SUPPLIER = "BH Beauty Distribuidora";
/** The stand-in's "Áudio › Fones de Ouvido" leaf (shopee.fixture.ts). */
const AUDIO_LEAF_ID = 100_031;
/** Shopee stores this spec connected: a stand-in shop may be live only once. */
const shopeeStoreIds: string[] = [];

test.afterAll(async () => {
  if (shopeeStoreIds.length > 0) {
    await database
      .update(storeConnections)
      .set({ status: "disconnected" })
      .where(inArray(storeConnections.id, shopeeStoreIds));
  }
  await database.$client.end();
});

async function tenantOf(email: string): Promise<string> {
  const [row] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (row === undefined) throw new Error(`conta ${email} sem perfil`);
  return row.tenantId;
}

/** A product of the supplier the reseller chose, with stock to sell. */
async function supplierProduct() {
  const [row] = await database
    .select({ id: supplierProducts.id, supplierId: suppliers.id })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(and(eq(suppliers.name, SUPPLIER), gt(supplierProducts.stock, 0)))
    .limit(1);
  if (row === undefined) throw new Error(`${SUPPLIER} sem produto com estoque`);
  return row;
}

/** A Shopee store of its own (the stand-in answers any shop), selling the supplier's products. */
async function connectShopeeStore(tenantId: string, supplierId: string): Promise<string> {
  const cipher = createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"));
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId,
      marketplace: "shopee",
      externalShopId: String(Date.now()).slice(-9),
      shopName: "Loja Shopee Categoria",
      accessTokenEnc: cipher.encrypt("e2e-shopee-token"),
      refreshTokenEnc: cipher.encrypt("e2e-shopee-refresh"),
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning({ id: storeConnections.id });
  if (store === undefined) throw new Error("Store missing");
  shopeeStoreIds.push(store.id);
  await database.insert(storeSuppliers).values({ storeConnectionId: store.id, supplierId });
  return store.id;
}

async function pickedCategory(tenantId: string, productId: string) {
  const [row] = await database
    .select({ categoryId: shopeeProductCategories.categoryId })
    .from(shopeeProductCategories)
    .where(
      and(
        eq(shopeeProductCategories.tenantId, tenantId),
        eq(shopeeProductCategories.supplierProductId, productId),
      ),
    );
  return row?.categoryId ?? null;
}

async function signUpWithShopeeStore(page: Page, name: string) {
  const email = await signUp(page, name);
  await expect(page).toHaveURL(/\/onboarding/);
  await completeOnboarding(page);
  await expect(page).toHaveURL(/\/lojas/);
  const tenantId = await tenantOf(email);
  const product = await supplierProduct();
  const storeId = await connectShopeeStore(tenantId, product.supplierId);
  return { tenantId, productId: product.id, storeId };
}

/** Searches "fone" and picks the stand-in's "Fones de Ouvido". */
async function pickHeadphones(scope: Page) {
  await scope.getByRole("searchbox", { name: /Que produto é este/ }).fill("fone");
  const choice = scope.getByRole("radio", { name: /Fones de Ouvido/ });
  // The hidden radio is placed by its own card, so keyboard focus never scrolls the page away.
  const placedByCard = await choice.evaluate(
    (radio) => radio instanceof HTMLElement && radio.offsetParent === radio.closest("label"),
  );
  expect(placedByCard).toBe(true);
  await scope.getByText("Fones de Ouvido", { exact: true }).click();
  return choice;
}

/** A publication Shopee refused because it suggested no category. */
async function insertRefusedListing(tenantId: string, productId: string, storeId: string) {
  const [listing] = await database
    .insert(listings)
    .values({
      tenantId,
      supplierProductId: productId,
      title: "Fone sem fio com estojo",
      description: "Fone sem fio com estojo de carga.",
      priceCents: 9_990,
    })
    .returning({ id: listings.id });
  if (listing === undefined) throw new Error("Listing missing");
  await database.insert(listingTargets).values({
    tenantId,
    listingId: listing.id,
    storeConnectionId: storeId,
    status: "error",
    errorReason: SHOPEE_NO_CATEGORY_REFUSAL,
    errorFixedBy: "title",
    idempotencyKey: randomUUID(),
  });
}

/** Opens "Escolher categoria", picks "Fones de Ouvido" and answers its one question. */
async function pickAndAnswerInDialog(page: Page) {
  await gotoHydrated(page, "/publicacoes");
  await page.getByRole("button", { name: "Escolher categoria" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Escolha a categoria na Shopee" });
  await expect(await pickHeadphones(page)).toBeChecked();
  await expect(dialog.getByText(/Contém Bluetooth/)).toBeVisible();
  await dialog.getByRole("radio", { name: "Sim", exact: true }).check();
  return dialog;
}

test("escolhe a categoria da Shopee num anúncio recusado e publica de novo", async ({ page }) => {
  test.setTimeout(120_000);
  const { tenantId, productId, storeId } = await signUpWithShopeeStore(page, "Revenda Categoria");
  await insertRefusedListing(tenantId, productId, storeId);

  await gotoHydrated(page, "/publicacoes");
  await page.getByRole("button", { name: "Escolher categoria" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Escolha a categoria na Shopee" });
  await dialog.getByRole("button", { name: "Publicar de novo" }).click();
  await expect(dialog.getByText("Escolha uma categoria da lista antes de publicar.")).toBeVisible();

  await expect(await pickHeadphones(page)).toBeChecked();
  // The chosen category's own questions load before the publication goes out again.
  await expect(dialog.getByText(/Contém Bluetooth/)).toBeVisible();
  await dialog.getByRole("radio", { name: "Sim", exact: true }).check();
  await dialog.getByRole("button", { name: "Publicar de novo" }).click();

  await expect(
    page.getByText("Categoria salva. Estamos publicando na Shopee de novo.").filter({
      visible: true,
    }),
  ).toBeVisible();
  await expect.poll(() => pickedCategory(tenantId, productId)).toBe(AUDIO_LEAF_ID);
});

test("envia a escolha uma vez só com clique duplo em Publicar de novo", async ({ page }) => {
  test.setTimeout(120_000);
  const { tenantId, productId, storeId } = await signUpWithShopeeStore(
    page,
    "Revenda Clique Duplo",
  );
  await insertRefusedListing(tenantId, productId, storeId);
  const dialog = await pickAndAnswerInDialog(page);
  let sends = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("_serverFn")) sends += 1;
  });

  await dialog.getByRole("button", { name: "Publicar de novo" }).dblclick();

  await expect(
    page.getByText("Categoria salva. Estamos publicando na Shopee de novo.").filter({
      visible: true,
    }),
  ).toBeVisible();
  await expect.poll(() => pickedCategory(tenantId, productId)).toBe(AUDIO_LEAF_ID);
  expect(sends).toBe(1);
});

test("escolhe a categoria da Shopee na tela de publicar quando ela não sugere uma", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { tenantId, productId } = await signUpWithShopeeStore(page, "Revenda Publicar Categoria");

  await gotoHydrated(page, `/publicacoes/nova?productId=${productId}`);
  await expect(page.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
  await waitForListingAi(page);
  await continueToText(page);
  await page.getByLabel("Título").fill(`Fone ${E2E_SHOPEE_NO_CATEGORY_WORD} com estojo`);
  await continueToPrice(page);

  await expect(page.getByText(/A Shopee não achou sozinha a categoria/)).toBeVisible({
    timeout: 20_000,
  });
  await pickHeadphones(page);

  // Choosing a category here replaces the picker with the saved category.
  await expect(page.getByText(/Categoria na Shopee:\s*Fones de Ouvido/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(/Contém Bluetooth/)).toBeVisible();
  await expect.poll(() => pickedCategory(tenantId, productId)).toBe(AUDIO_LEAF_ID);
});
