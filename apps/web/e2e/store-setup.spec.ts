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
import { gotoHydrated, signUp } from "./helpers";

const database = e2eDatabase();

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
    await expect(page.getByRole("heading", { name: "Aprovar plano da Loja Pronta" })).toBeVisible();
    await page.getByLabel("Loja Shopee").selectOption(store.id);
    await page.getByRole("button", { name: "Conferir atributos da Shopee" }).click();
    const attributes = page.getByLabel(/Contém Bluetooth/);
    await expect(attributes).toHaveCount(5);
    for (const attribute of await attributes.all()) {
      await attribute.selectOption("502");
    }
    await page.getByRole("button", { name: "Aprovar e publicar" }).click();
    await expect(page.getByRole("link", { name: "Ver publicações" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: "Ver publicações" })).toBeVisible();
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
