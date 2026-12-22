import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { upsertStoreConnection } from "@sellbridge/database/repositories";
import {
  listings,
  member,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { and, eq } from "drizzle-orm";
import {
  createTestSupplierProduct,
  publishTestProduct,
  testStoreInput,
} from "../../../packages/database/src/testing/fixtures";
import { e2eDatabase } from "./database";
import { completeOnboarding, gotoHydrated, signUp } from "./helpers";

const database = e2eDatabase();
const stamp = randomUUID().slice(0, 8);
const HAIRBAND = `Faixa de cabelo infantil com flores ${stamp}`;
const WALLET = `CARTEIRA DE COURO ${stamp}`;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;

test.beforeAll(async () => {
  supplier = await createTestSupplierProduct(database, {
    sku: `FAIXA-${stamp}`,
    title: HAIRBAND,
    costCents: 969,
    suggestedPriceCents: 1990,
    stock: 100,
  });
  await database.insert(supplierProducts).values(
    ["BEGE", "PRETO"].map((color) => ({
      supplierId: supplier.supplierId,
      sku: `CARTEIRA-${color}-${stamp}`,
      title: `${WALLET} - ${color}`,
      costCents: 2000,
      suggestedPriceCents: 4990,
      stock: 5,
    })),
  );
});

test.afterAll(async () => {
  // A listed product cannot be deleted, and the supplier goes with its products.
  await database.delete(listings).where(eq(listings.supplierProductId, supplier.productId));
  await supplier.cleanup();
  await database.$client.end();
});

async function addStore(email: string, shopName: string) {
  const [account] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (account === undefined) throw new Error(`Conta de teste sem perfil: ${email}`);
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(account.tenantId, randomUUID()),
    marketplace: "shopee",
    shopName,
  });
  return { tenantId: account.tenantId, storeId: store.id };
}

async function setSupplierActive(active: boolean) {
  await database.update(suppliers).set({ active }).where(eq(suppliers.id, supplier.supplierId));
}

async function openSupplier(page: Page) {
  await gotoHydrated(page, `/fornecedores/${supplier.supplierId}`);
  await expect(page.getByRole("article")).toHaveCount(2);
}

function publishControls(page: Page) {
  return page
    .getByRole("article")
    .getByRole("button", { name: "Publicar", exact: true })
    .or(page.getByRole("article").getByRole("link", { name: "Publicar", exact: true }));
}

test("sem loja conectada, vender o produto leva a Lojas com o fornecedor escolhido", async ({
  page,
}) => {
  await signUp(page, "Revendedora Sem Loja Ainda");
  await completeOnboarding(page);
  await openSupplier(page);
  await expect(publishControls(page)).toHaveCount(0);

  await page.getByRole("button", { name: HAIRBAND }).click();
  const window = page.getByRole("dialog", { name: HAIRBAND });
  await expect(
    window.getByText("Este fornecedor ainda não está em nenhuma loja sua."),
  ).toBeVisible();
  await window.getByRole("link", { name: "Vender este produto" }).click();

  await expect(page).toHaveURL(new RegExp(`/lojas\\?fornecedor=${supplier.supplierId}`));
});

test("o cartão abre os detalhes e o botão verde leva ao Catálogo no produto", async ({ page }) => {
  test.setTimeout(120_000);
  const email = await signUp(page, "Revendedora Clica no Produto");
  await completeOnboarding(page);
  await addStore(email, "Loja Um");
  const { storeId: secondStoreId } = await addStore(email, "Loja Dois");
  await openSupplier(page);
  await expect(publishControls(page)).toHaveCount(0);

  // The keyboard opens the window, and closing it gives the focus back to the card.
  const card = page.getByRole("button", { name: WALLET });
  await card.focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: WALLET });
  await expect(details.getByText("Bege", { exact: false }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(card).toBeFocused();

  // Anywhere on the card, not only on its name: the click lands on what covers the price.
  await page
    .getByRole("article")
    .filter({ hasText: WALLET })
    .getByText("Custo")
    .click({ force: true });
  await details.getByRole("button", { name: "Vender este produto" }).click();
  const question = page.getByRole("dialog", { name: "Em qual loja você quer vender?" });
  await expect(question.getByRole("radio", { name: /Loja Um/ })).toBeFocused();
  await question.getByRole("button", { name: "Voltar" }).click();
  await expect(details.getByRole("button", { name: "Vender este produto" })).toBeFocused();
  await page.keyboard.press("Enter");
  await question.getByText("Loja Dois").click();
  const confirm = question.getByRole("button", { name: "Adicionar e ver no Catálogo" });

  // Refused by the server: the reason shows beside the button and she stays here.
  await setSupplierActive(false);
  await confirm.click();
  await expect(question.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/fornecedores/${supplier.supplierId}`));
  await setSupplierActive(true);

  await confirm.dblclick();
  await expect(page).toHaveURL(/\/catalogo\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get("store")).toBe(secondStoreId);
  expect(url.searchParams.get("supplier")).toBe(supplier.supplierId);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article").getByRole("heading", { name: WALLET })).toBeVisible();
  await expect(page.getByText("Fornecedor adicionado a Loja Dois.")).toBeVisible();
  const links = await database
    .select({ storeId: storeSuppliers.storeConnectionId })
    .from(storeSuppliers)
    .where(
      and(
        eq(storeSuppliers.supplierId, supplier.supplierId),
        eq(storeSuppliers.storeConnectionId, secondStoreId),
      ),
    );
  expect(links).toHaveLength(1);

  await page.getByRole("button", { name: "Ver todos os produtos deste fornecedor" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);

  // Back on the supplier's page, its products are published right from the card and the window.
  await page.getByRole("link", { name: "Ver fornecedor" }).click();
  await expect(publishControls(page)).toHaveCount(2);
  await page.getByRole("button", { name: HAIRBAND }).click();
  const publish = page
    .getByRole("dialog", { name: HAIRBAND })
    .getByRole("link", { name: "Publicar", exact: true });
  await publish.click();
  await expect(page).toHaveURL(/\/publicacoes\/nova\?productId=/);
});

/** The window's store question for the hairband, with every store of the account to choose from. */
async function askStoreForHairband(page: Page) {
  await openSupplier(page);
  await page.getByRole("button", { name: HAIRBAND }).click();
  await page
    .getByRole("dialog", { name: HAIRBAND })
    .getByRole("button", { name: "Vender este produto" })
    .click();
  return page.getByRole("dialog", { name: "Em qual loja você quer vender?" });
}

test("sem internet, a janela avisa na hora e o aviso some ao escolher outra loja", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = await signUp(page, "Revendedora Sem Internet");
  await completeOnboarding(page);
  await addStore(email, "Loja Um");
  await addStore(email, "Loja Dois");
  const question = await askStoreForHairband(page);
  const confirm = question.getByRole("button", { name: "Adicionar e ver no Catálogo" });

  await page.route("**/_serverFn/**", (route) => route.abort("internetdisconnected"));
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await confirm.click();
  await expect(question.getByRole("alert")).toHaveText(
    "Sem conexão. Confira a internet e tente de novo.",
  );
  await question.getByText("Loja Dois").click();
  await expect(question.getByRole("alert")).toHaveCount(0);

  await page.unroute("**/_serverFn/**");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await confirm.click();
  await expect(page.getByText("Fornecedor adicionado a Loja Dois.")).toBeVisible();
});

test("depois de publicado, o Catálogo não manda mais publicar o produto", async ({ page }) => {
  test.setTimeout(120_000);
  const email = await signUp(page, "Revendedora Já Publicou");
  await completeOnboarding(page);
  const seller = await addStore(email, "Loja Única");
  const question = await askStoreForHairband(page);
  await question.getByRole("button", { name: "Adicionar e ver no Catálogo" }).click();
  await expect(page.getByText("Agora é só publicar o produto.")).toBeVisible();

  await publishTestProduct(database, supplier.productId, [seller]);
  await page.reload();

  await expect(page.getByText("Fornecedor adicionado a Loja Única.")).toBeVisible();
  await expect(page.getByText("Agora é só publicar o produto.")).toHaveCount(0);
});
