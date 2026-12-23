import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  listings,
  listingTargets,
  member,
  storeConnections,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { e2eDatabase } from "./database";
import { requireEnvironmentVariable } from "./environment";
import {
  completeOnboarding,
  continueToPrice,
  continueToText,
  gotoHydrated,
  publishAndSeeListings,
  signUp,
} from "./helpers";

const STORE = "Loja Capa Própria";
const STATUS_TIMEOUT = 30_000;
const database = e2eDatabase();
/** What each test sells, taken off the shared catalog when the test ends. */
let sold: { productId: string; storeId: string; supplierId: string } | null = null;

test.afterEach(async () => {
  if (sold === null) return;
  await database.delete(listings).where(eq(listings.supplierProductId, sold.productId));
  await database.delete(storeConnections).where(eq(storeConnections.id, sold.storeId));
  await database.delete(suppliers).where(eq(suppliers.id, sold.supplierId));
  sold = null;
});

test.afterAll(async () => {
  await database.$client.end();
});

/** A wide phone photo: the square cover gets white margins. */
async function phonePhoto() {
  const product = await sharp({
    create: { width: 400, height: 600, channels: 3, background: "#7a3b1d" },
  })
    .png()
    .toBuffer();
  const buffer = await sharp({
    create: { width: 1600, height: 900, channels: 3, background: "#d9c7a8" },
  })
    .composite([{ input: product, left: 300, top: 150 }])
    .jpeg()
    .toBuffer();
  return { name: "minha-foto.jpg", mimeType: "image/jpeg", buffer };
}

/** The seeded products have no photo, and without the supplier's there is no cover to replace. */
async function productWithPhoto() {
  const stamp = randomUUID().slice(0, 8);
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Fornecedor capa E2E ${stamp}`, niche: "Casa", state: "SP", city: "Teste" })
    .returning({ id: suppliers.id });
  if (supplier === undefined) throw new Error("Supplier missing");
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId: supplier.id,
      sku: `COVER-E2E-${stamp}`,
      title: `Luminária capa E2E ${stamp}`,
      description: "Luminária de mesa com haste flexível e luz branca.",
      costCents: 2000,
      suggestedPriceCents: 7990,
      stock: 50,
      // Never answers: a supplier photo that cannot be read must not stop the reseller.
      imageUrls: ["https://imagens.sellbridge.test/luminaria.jpg"],
    })
    .returning({ id: supplierProducts.id, supplierId: supplierProducts.supplierId });
  if (product === undefined) throw new Error("Product missing");
  return product;
}

/** A reseller with a stand-in Mercado Livre store that sells one product with a photo. */
async function resellerWithStore(page: Page, name: string) {
  const email = await signUp(page, name);
  await expect(page).toHaveURL(/\/onboarding/);
  await completeOnboarding(page);
  await expect(page).toHaveURL(/\/lojas/);
  const [tenant] = await database
    .select({ id: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (tenant === undefined) throw new Error("Workspace missing");
  const product = await productWithPhoto();
  const cipher = createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"));
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId: tenant.id,
      marketplace: "mercado_livre",
      externalShopId: String(Date.now()),
      shopName: STORE,
      accessTokenEnc: cipher.encrypt("mock-access-token"),
      refreshTokenEnc: cipher.encrypt("mock-refresh-token"),
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning({ id: storeConnections.id });
  if (store === undefined) throw new Error("Store missing");
  await database
    .insert(storeSuppliers)
    .values({ storeConnectionId: store.id, supplierId: product.supplierId });
  sold = { productId: product.id, storeId: store.id, supplierId: product.supplierId };
  return { tenantId: tenant.id, productId: product.id, storeId: store.id };
}

async function coverOf(tenantId: string): Promise<string | undefined> {
  const [row] = await database
    .select({ imageUrls: listings.imageUrls })
    .from(listings)
    .where(eq(listings.tenantId, tenantId));
  return row?.imageUrls?.[0];
}

function countUploads(page: Page) {
  const uploads = { count: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/publicacao/foto-propria")) {
      uploads.count += 1;
    }
  });
  return uploads;
}

function sentPhotoDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Sua foto" });
}

test("publica com a foto da revendedora no lugar da capa da IA", async ({ page }) => {
  test.setTimeout(120_000);
  const { tenantId, productId } = await resellerWithStore(page, "Revenda Foto Própria");
  const uploads = countUploads(page);
  await gotoHydrated(page, `/publicacoes/nova?productId=${productId}`);

  await page.getByLabel("Escolher a sua foto").setInputFiles(await phonePhoto());
  const dialog = sentPhotoDialog(page);
  await dialog.getByRole("button", { name: "Ajustar foto" }).click();
  await dialog.getByRole("slider", { name: "Aproximar" }).fill("1.5");
  await dialog.getByLabel("Sua foto. Use as setas para mover.").press("ArrowLeft");
  await dialog.getByRole("button", { name: "Usar esta foto" }).dblclick();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^A capa é a sua foto\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Minha foto" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(uploads.count).toBe(1);

  await continueToText(page);
  await continueToPrice(page);
  await publishAndSeeListings(page);
  await expect(page.getByText(`No ar na ${STORE}`).filter({ visible: true })).toBeVisible({
    timeout: STATUS_TIMEOUT,
  });
  const cover = await coverOf(tenantId);
  expect(cover).toContain(`/api/publicacao/foto-propria/${tenantId}/${productId}_`);
  const served = await page.request.get(cover ?? "");
  const { width, height } = await sharp(await served.body()).metadata();
  expect(width).toBe(height);
});

test("volta para a capa da IA sem perder a foto enviada", async ({ page }) => {
  test.setTimeout(120_000);
  const { productId } = await resellerWithStore(page, "Revenda Troca Capa");
  await gotoHydrated(page, `/publicacoes/nova?productId=${productId}`);
  await page.getByLabel("Escolher a sua foto").setInputFiles(await phonePhoto());
  await sentPhotoDialog(page).getByRole("button", { name: "Usar esta foto" }).click();

  await page.getByRole("button", { name: "Capa da IA" }).click();

  await expect(page.getByText(/^A capa é a sua foto\./)).toBeHidden();
  await expect(page.getByRole("button", { name: "Ajustar foto" })).toBeHidden();
  await page.getByRole("button", { name: "Minha foto" }).click();
  await expect(page.getByRole("button", { name: "Ajustar foto" })).toBeVisible();
});

test("explica quando a foto não serve e deixa escolher outra", async ({ page }) => {
  test.setTimeout(120_000);
  const { productId } = await resellerWithStore(page, "Revenda Foto Ruim");
  await gotoHydrated(page, `/publicacoes/nova?productId=${productId}`);
  const small = await sharp((await phonePhoto()).buffer)
    .resize(400)
    .jpeg()
    .toBuffer();
  const input = page.getByLabel("Escolher a sua foto");
  const dialog = sentPhotoDialog(page);

  await input.setInputFiles({ name: "pequena.jpg", mimeType: "image/jpeg", buffer: small });
  await dialog.getByRole("button", { name: "Usar esta foto" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/^Essa foto é pequena demais \(400 × 225\)/);
  await expect(dialog.getByRole("button", { name: "Escolher outra foto" })).toBeVisible();

  const huge = Buffer.alloc(11 * 1024 * 1024);
  await input.setInputFiles({ name: "grande.jpg", mimeType: "image/jpeg", buffer: huge });
  await expect(dialog.getByRole("alert")).toHaveText(
    "Essa foto tem 11 MB, e o limite é 10 MB. Escolha uma foto menor.",
  );
  await expect(dialog.getByRole("button", { name: "Usar esta foto" })).toBeHidden();
});

test("publica o anúncio que esperava a capa com a foto enviada", async ({ page }) => {
  test.setTimeout(120_000);
  const reseller = await resellerWithStore(page, "Revenda Esperando Capa");
  const { tenantId, productId, storeId } = reseller;
  const [listing] = await database
    .insert(listings)
    .values({
      tenantId,
      supplierProductId: productId,
      title: "Anúncio esperando a capa",
      description: "Produto de teste.",
      priceCents: 19_990,
    })
    .returning({ id: listings.id });
  if (listing === undefined) throw new Error("Listing missing");
  await database.insert(listingTargets).values({
    tenantId,
    listingId: listing.id,
    storeConnectionId: storeId,
    status: "error",
    errorReason: COVER_CHOICE_NEEDED_REASON,
    idempotencyKey: randomUUID(),
  });
  await gotoHydrated(page, "/publicacoes");
  const card = page.getByRole("article", { name: "Anúncio esperando a capa" });
  await expect(card.getByText("Esperando a capa").filter({ visible: true }).first()).toBeVisible();
  await expect(card.getByRole("button", { name: "Gerar com a IA" })).toBeVisible();

  await card.getByLabel("Escolher a sua foto").setInputFiles(await phonePhoto());
  await sentPhotoDialog(page).getByRole("button", { name: "Publicar com esta foto" }).dblclick();

  await expect(
    page.getByText("Publicando com a sua foto.").filter({ visible: true }),
  ).toBeVisible();
  await expect(card.getByText(`No ar na ${STORE}`).filter({ visible: true })).toBeVisible({
    timeout: STATUS_TIMEOUT,
  });
  expect(await coverOf(tenantId)).toContain(`/api/publicacao/foto-propria/${tenantId}/`);
});
