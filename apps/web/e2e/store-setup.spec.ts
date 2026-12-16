import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  developerApiKeys,
  lojaProntaLinks,
  member,
  organization,
  storeConnections,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { requireEnvironmentVariable } from "./environment";
import { DEMO_USER, gotoHydrated, signIn, signUp } from "./helpers";

const database = e2eDatabase();

test("invalid and unknown approval links offer a way back without a retry loop", async ({
  page,
}) => {
  await signIn(page, DEMO_USER);
  for (const token of ["invalid", randomUUID()]) {
    const response = await page.goto(`/aprovar-loja/${token}`);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: "Link da Loja Pronta indisponível" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Voltar ao painel" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

async function createPlan(email: string) {
  const [seller] = await database
    .select({ userId: user.id, tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (!seller) throw new Error("Missing test seller");
  const subject = randomUUID();
  await database.insert(lojaProntaLinks).values({ subject, ...seller });
  const developerId = randomUUID();
  await database.insert(user).values({
    id: developerId,
    name: "Test integration",
    email: "setup-integration@sellbridge.test",
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const secret = `sb_dev_${randomBytes(32).toString("base64url")}`;
  await database.insert(developerApiKeys).values({
    name: "Store setup test",
    prefix: secret.slice(0, 13),
    secretHash: createHash("sha256").update(secret).digest("hex"),
    scopes: ["store-setups:create", "store-setups:read"],
    createdByUserId: developerId,
    expiresAt: new Date(Date.now() + 120_000),
  });
  const [supplier] = await database
    .insert(suppliers)
    .values({
      name: "Fornecedor dos anúncios",
      niche: "Casa",
      state: "SP",
      city: "São Paulo",
    })
    .returning();
  const cipher = createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"));
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId: seller.tenantId,
      marketplace: "shopee",
      externalShopId: "880077161",
      shopName: "Minha Shopee de teste",
      accessTokenEnc: cipher.encrypt("test-token"),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    })
    .returning();
  if (!supplier || !store) throw new Error("Missing publication fixtures");
  await database
    .insert(storeSuppliers)
    .values({ storeConnectionId: store.id, supplierId: supplier.id });
  const products = await database
    .insert(supplierProducts)
    .values(
      Array.from({ length: 5 }, (_, index) => ({
        supplierId: supplier.id,
        sku: `SALE-${index}`,
        title: `Abajur de mesa número ${index + 1}`,
        description: "Abajur de mesa com acabamento do catálogo.",
        costCents: 1500,
        stock: 10,
        suggestedPriceCents: 8900,
      })),
    )
    .returning();
  return {
    store,
    developerId,
    seller,
    secret,
    plan: {
      subject,
      supplierId: supplier.id,
      products: products.map(({ id, title, description }) => ({
        productId: id,
        title,
        description,
        priceCents: 8900,
      })),
    },
  };
}

test.afterAll(async () => database.$client.end());

test("approves five listings after reviewing the Shopee shop and attributes", async ({
  page,
  request,
}) => {
  const email = await signUp(page, "Cliente Loja Pronta");
  const { seller, developerId, store, secret, plan } = await createPlan(email);
  try {
    const headers = { Authorization: `Bearer ${secret}`, "Idempotency-Key": randomUUID() };
    const response = await request.post("/api/dev/v1/store-setups", { headers, data: plan });
    expect(response.status()).toBe(201);
    const { data } = await response.json();
    const path = new URL(data.approvalUrl).pathname;
    await gotoHydrated(page, path);
    const title = page.getByRole("heading", { name: "Aprovar plano da Loja Pronta" });
    const shop = page.getByRole("combobox", { name: "Loja Shopee" });
    await expect(title).toBeVisible();
    await expect(page.locator("main form")).toHaveAttribute("method", "post");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(title).toHaveCSS("font-size", "28px");
      await expect(shop).toHaveCSS("height", "44px");
    }
    const reviewButton = page.getByRole("button", { name: "Conferir atributos da Shopee" });
    await expect(shop).toHaveAttribute("aria-invalid", "false");
    await reviewButton.press("Enter");
    await expect(shop).toBeFocused();
    await expect(shop).toHaveAttribute("aria-invalid", "true");
    await expect(shop).toHaveAccessibleDescription("Escolha a loja.");

    await page.setViewportSize({ width: 390, height: 320 });
    await shop.scrollIntoViewIfNeeded();
    await shop.press("Enter");
    const shopMenu = page.getByRole("listbox");
    await expect
      .poll(() =>
        shopMenu.evaluate(
          (menu) => {
            const style = getComputedStyle(menu);
            const available = Number.parseFloat(
              style.getPropertyValue("--radix-select-content-available-height"),
            );
            return Number.parseFloat(style.maxHeight) <= available + 0.5;
          },
          undefined,
          { timeout: 1_000 },
        ),
      )
      .toBe(true);
    await page.getByRole("option", { name: store.shopName }).click({ timeout: 10_000 });
    await expect(shop).toHaveAttribute("aria-invalid", "false");
    await expect(shop).toHaveAccessibleDescription("");
    await page.setViewportSize({ width: 390, height: 900 });
    await reviewButton.press("Enter");
    const attributes = page.getByRole("combobox", { name: /Contém Bluetooth/ });
    await expect(attributes).toHaveCount(5);
    await expect(attributes.first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(attributes.nth(1)).toBeFocused();
    for (const attribute of await attributes.all()) {
      await expect(attribute).toHaveCSS("height", "44px");
      await attribute.click();
      await page.getByRole("option", { name: "Não", exact: true }).click();
    }
    await page.getByRole("button", { name: "Aprovar e publicar" }).press("Enter");
    const publicationStatus = page.getByRole("status", { name: "Andamento da publicação" });
    await expect(publicationStatus).toBeFocused();
    await expect(page.getByRole("link", { name: "Ver publicações" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: "Ver publicações" })).toBeVisible();
    await expect(publicationStatus).not.toBeFocused();
    const status = await request.get(`/api/dev/v1/store-setups/${data.setupId}`, { headers });
    expect(status.status()).toBe(200);
    const result = await status.json();
    expect(result.data.products).toHaveLength(5);
    expect(
      result.data.products.every(
        (product: { listingIds: string[] }) => product.listingIds.length === 1,
      ),
    ).toBe(true);
    // The fixture intentionally has no package weight. The regular Shopee worker reports the
    // failure for each item while preserving the approved receipt and all five listings.
    await expect
      .poll(async () => {
        const current = await request.get(`/api/dev/v1/store-setups/${data.setupId}`, { headers });
        return (await current.json()).data.status;
      })
      .toBe("failed");
  } finally {
    await database.delete(organization).where(eq(organization.id, seller.tenantId));
    await database.delete(user).where(eq(user.id, seller.userId));
    await database.delete(user).where(eq(user.id, developerId));
    await database.delete(suppliers).where(eq(suppliers.id, plan.supplierId));
  }
});
