import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { listingAiGenerations } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { ADMIN_USER, DEMO_USER, gotoHydrated, signIn } from "./helpers";

const database = e2eDatabase();
test.afterAll(() => database.$client.end());

test("shows the cost by store to admins and serves the generated photo without a session", async ({
  page,
  request,
}) => {
  const storeId = randomUUID();
  const imageId = randomUUID();
  const storeName = `Loja piloto ${storeId.split("-")[0]}`;
  const scope = {
    storeId,
    storeName,
    marketplace: "shopee",
    publicationId: randomUUID(),
    sourceHash: "ai-costs-e2e",
  } as const;
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK2sAAAAASUVORK5CYII=",
    "base64",
  );
  await database.insert(listingAiGenerations).values([
    { ...scope, step: 0, model: "deepseek-flash", costUsdNanos: 215_000 },
    {
      ...scope,
      id: imageId,
      step: 1,
      model: "gpt-image-2.6-flare",
      image,
      imageMimeType: "image/png",
      costUsdNanos: 33_675_000,
    },
    { ...scope, step: 2, model: "gpt-image-2.6-flare" },
  ]);

  try {
    const response = await request.get(`/api/publicacao/imagens/${imageId}`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("image/png");
    expect(await response.body()).toEqual(image);
    expect((await request.get(`/api/publicacao/imagens/${randomUUID()}`)).status()).toBe(404);

    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/admin/configuracoes");
    await expect(page.getByRole("heading", { name: "Custos de IA por loja" })).toHaveCount(0);
    await page.context().clearCookies();

    await signIn(page, ADMIN_USER);
    await gotoHydrated(page, "/admin/configuracoes");
    const region = page.getByRole("region", { name: "Custos de IA por loja" });
    const row = region.getByRole("row").filter({ hasText: storeName });
    await expect(row.getByRole("rowheader")).toContainText("Shopee");
    await expect(row.getByText("1 sem medição")).toBeVisible();
    await expect(row.getByRole("cell", { name: /0,0339/ })).toHaveCount(2);
  } finally {
    await database.delete(listingAiGenerations).where(eq(listingAiGenerations.storeId, storeId));
  }
});
