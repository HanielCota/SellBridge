import { expect, type Page, test } from "@playwright/test";
import { createListingWithTargets } from "@sellbridge/database/repositories";
import {
  listingTargets,
  member,
  storeConnections,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { AI_COVER_WAITING_REASON } from "@sellbridge/shared/listing-ai";
import { and, eq, inArray } from "drizzle-orm";
import {
  chooseConnectedStoreSupplier,
  completeOnboarding,
  gotoHydrated,
  signUp,
  waitForHydration,
} from "./helpers";
import { e2eDatabase } from "./database";

const database = e2eDatabase();
const SUPPLIER = "BH Beauty Distribuidora";
const SHOP_NAME = "Loja Andamento";

test.afterAll(async () => {
  await database.$client.end();
});

async function connectMockStore(page: Page) {
  await gotoHydrated(page, "/lojas");
  await page.getByRole("link", { name: "Conectar Mercado Livre" }).click();
  await expect(page.getByRole("heading", { name: "Autorizar o SellBridge" })).toBeVisible();
  await waitForHydration(page);
  await page.getByLabel("Nome da loja").fill(SHOP_NAME);
  await page.getByRole("button", { name: "Autorizar acesso" }).click();
  await expect(page).toHaveURL(/\/lojas/);
}

/** Listings queued for the new store, as right after "Publicar selecionados", with no job run. */
async function queuedListings(email: string, count: number): Promise<string[]> {
  const [store] = await database
    .select({ tenantId: storeConnections.tenantId, storeId: storeConnections.id })
    .from(storeConnections)
    .innerJoin(member, eq(member.organizationId, storeConnections.tenantId))
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(user.email, email), eq(storeConnections.shopName, SHOP_NAME)));
  const products = await database
    .select({ id: supplierProducts.id, costCents: supplierProducts.costCents })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(eq(suppliers.name, SUPPLIER))
    .limit(count);
  if (store === undefined || products.length < count) {
    throw new Error("Loja ou produto do fornecedor ausente no banco de teste");
  }
  const ids: string[] = [];
  for (const [index, product] of products.entries()) {
    const created = await createListingWithTargets(
      database,
      store.tenantId,
      {
        supplierProductId: product.id,
        title: `Anúncio andamento ${index}`,
        description: "",
        priceCents: product.costCents * 4,
      },
      [store.storeId],
    );
    ids.push(...created.targetIds);
  }
  return ids;
}

async function setStatus(
  ids: readonly string[],
  change: { status: "pending" | "published" | "error"; errorReason?: string | null },
) {
  await database
    .update(listingTargets)
    .set({ status: change.status, errorReason: change.errorReason ?? null })
    .where(inArray(listingTargets.id, [...ids]));
}

function floatingButton(page: Page) {
  return page.getByTestId("publish-progress-floating");
}

test("the floating button follows a publishing round across pages and reloads until dismissed", async ({
  page,
}) => {
  const email = await signUp(page, "Revendedora Andamento");
  await completeOnboarding(page);
  await connectMockStore(page);
  await chooseConnectedStoreSupplier(page, SUPPLIER);
  await expect(floatingButton(page)).toHaveCount(0);

  const [first, second, third] = await queuedListings(email, 3);
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error("Anúncios de teste não foram criados");
  }
  await gotoHydrated(page, "/dashboard");
  await expect(floatingButton(page)).toContainText("Publicando 0 de 3");

  await setStatus([first], { status: "published" });
  await gotoHydrated(page, "/pedidos");
  await expect(floatingButton(page)).toContainText("Publicando 1 de 3");

  await setStatus([second, third], { status: "pending", errorReason: AI_COVER_WAITING_REASON });
  await page.reload();
  await waitForHydration(page);
  await expect(floatingButton(page)).toContainText("Esperando a foto da capa · 1 de 3");
  await floatingButton(page)
    .getByRole("button", { name: /Esperando a foto da capa/ })
    .click();
  await expect(
    page.getByText("Os anúncios vão ao ar sozinhos assim que a foto ficar pronta."),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await setStatus([second], { status: "published" });
  await setStatus([third], { status: "error", errorReason: "Categoria recusada" });
  await page.reload();
  await waitForHydration(page);
  await expect(floatingButton(page)).toContainText("2 publicados · 1 precisa de você");

  await floatingButton(page)
    .getByRole("button", { name: /precisa de você/ })
    .click();
  await page.getByRole("link", { name: "Ver o anúncio com erro" }).click();
  await expect(page).toHaveURL(/\/publicacoes\?status=error/);
  await expect(floatingButton(page)).toContainText("2 publicados · 1 precisa de você");

  await page.getByRole("button", { name: "Dispensar aviso da publicação" }).click();
  await expect(floatingButton(page)).toHaveCount(0);
  await page.reload();
  await waitForHydration(page);
  await expect(floatingButton(page)).toHaveCount(0);
});
