import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { listingAiDrafts, organization, supplierProducts } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { ADMIN_USER, DEMO_USER, E2E_AI_COSTS_PASSWORD, gotoHydrated, signIn } from "./helpers";

const database = e2eDatabase();
test.afterAll(() => database.$client.end());

test("shows the AI cost by reseller to admins after the tab password and serves the finished photo without a session", async ({
  page,
  request,
}) => {
  const tenantId = randomUUID();
  const photoId = randomUUID();
  const resellerName = `Revenda IA ${tenantId.split("-")[0]}`;
  const [product] = await database
    .select({ id: supplierProducts.id })
    .from(supplierProducts)
    .limit(1);

  if (product === undefined) {
    throw new Error("The e2e seed has no supplier product");
  }

  const draft = { tenantId, supplierProductId: product.id } as const;
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK2sAAAAASUVORK5CYII=",
    "base64",
  );
  await database
    .insert(organization)
    .values({ id: tenantId, name: resellerName, slug: `ai-${tenantId}`, createdAt: new Date() });
  await database.insert(listingAiDrafts).values([
    {
      ...draft,
      kind: "description",
      photoPosition: 0,
      attempt: 1,
      status: "ready",
      description: "Texto novo",
      model: "deepseek-flash",
      costUsdNanos: 215_000,
    },
    {
      ...draft,
      id: photoId,
      kind: "photo",
      photoPosition: 0,
      attempt: 1,
      status: "ready",
      image,
      imageMimeType: "image/png",
      model: "gpt-image-2.6-flare",
      costUsdNanos: 33_675_000,
    },
    {
      ...draft,
      kind: "photo",
      photoPosition: 1,
      attempt: 1,
      status: "failed",
      failureReason: "generation_failed",
      model: "gpt-image-2.6-flare",
    },
  ]);

  try {
    const response = await request.get(`/api/publicacao/fotos-ia/${photoId}`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("image/png");
    expect(await response.body()).toEqual(image);
    expect((await request.get(`/api/publicacao/fotos-ia/${randomUUID()}`)).status()).toBe(404);

    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/admin/custos-ia");
    await expect(page.getByRole("heading", { name: "Custos de IA por revendedor" })).toHaveCount(0);
    await page.context().clearCookies();

    await signIn(page, ADMIN_USER);
    await gotoHydrated(page, "/admin/configuracoes");
    await expect(page.getByRole("heading", { name: "Custos de IA por revendedor" })).toHaveCount(0);

    await gotoHydrated(page, "/admin/custos-ia");
    const password = page.getByLabel("Senha da aba");
    await password.fill("not-the-password");
    await page.getByRole("button", { name: "Ver custos" }).click();
    await expect(page.getByRole("alert")).toContainText("Senha incorreta");
    await expect(page.getByRole("heading", { name: "Custos de IA por revendedor" })).toHaveCount(0);

    await password.fill(E2E_AI_COSTS_PASSWORD);
    await page.getByRole("button", { name: "Ver custos" }).click();
    const region = page.getByRole("region", { name: "Custos de IA por revendedor" });
    const row = region.getByRole("row").filter({ hasText: resellerName });
    await expect(row.getByText("1 sem medição")).toBeVisible();
    await expect(row.getByRole("cell", { name: /0,0339/ })).toHaveCount(2);
  } finally {
    await database.delete(organization).where(eq(organization.id, tenantId));
  }
});
