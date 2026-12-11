import { expect, test } from "@playwright/test";
import { supplierProducts } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";
import { e2eDatabase } from "./database";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

const database = e2eDatabase();
const accounts = supplierAccounts(database);

test.afterAll(async () => {
  await accounts.removeAll();
  await database.$client.end();
});

async function giveBrand(email: string, name: string): Promise<void> {
  await giveTestBrand(database, email, name);
}

test("fornecedor recém-cadastrado vai direto para o cadastro da marca", async ({ page }) => {
  await accounts.signUp(page, "Ateliê Sem Marca");

  await expect(page).toHaveURL(/\/fornecedor\/painel\/marca\?perfil=[a-z0-9-]+$/);
  await expect(page.getByRole("heading", { name: "Cadastre sua marca" })).toBeVisible();

  await gotoHydrated(page, "/dashboard");
  await expect(page).toHaveURL(/\/fornecedor\/painel\/marca\?perfil=[a-z0-9-]+$/);
  await gotoHydrated(page, "/fornecedor/painel/pedidos");
  await expect(page).toHaveURL(/\/fornecedor\/painel\/marca\?perfil=[a-z0-9-]+$/);
});

test("fornecedor com marca abre o próprio painel com os dados carregados", async ({ page }) => {
  const email = await accounts.signUp(page, "Ateliê Com Marca");
  await giveBrand(email, "Ateliê Com Marca");

  await gotoHydrated(page, "/fornecedor/painel");
  // Item 38: before the first sale the home shows the first steps and what needs the supplier.
  await expect(
    page.getByRole("heading", { name: "Falta pouco para sua primeira venda" }),
  ).toBeVisible();
  // With nothing to accept or fix yet, the home's queue says so in place of the attention card.
  await expect(page.getByRole("heading", { name: "Nada esperando por você" })).toBeVisible();
  // The supplier's own menu: "Marca" sits in the sidebar foot only for a supplier.
  await expect(
    page.getByRole("complementary", { name: "Menu lateral" }).getByRole("link", { name: "Marca" }),
  ).toBeVisible();

  const profile = new URL(page.url()).searchParams.get("perfil");
  for (const name of ["Cadastrar o primeiro produto", "Completar minha marca"]) {
    const href = await page.getByRole("link", { name, exact: true }).getAttribute("href");
    expect(new URL(href ?? "", page.url()).searchParams.get("perfil")).toBe(profile);
  }

  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Produtos", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Produtos" })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Mais ações" }).click();
  await expect(page.getByRole("menuitem", { name: /Importar planilha/ })).toBeVisible();
});

for (const mobile of [false, true]) {
  test(`supplier can find product registration from the home panel on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const email = await accounts.signUp(page, "Supplier navigation fixture");
    await giveBrand(email, "Supplier navigation fixture");
    await gotoHydrated(page, "/fornecedor/painel");
    const create = page.getByRole("link", { name: "Cadastrar produto", exact: true });
    await expect(create).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Painel do fornecedor", exact: true }),
    ).toBeVisible();
    const profile = new URL(page.url()).searchParams.get("perfil");
    const target = await create.getAttribute("href");
    expect(new URL(target ?? "", page.url()).searchParams.get("perfil")).toBe(profile);
    await create.click();
    await expect(page.getByRole("heading", { name: "Novo produto", exact: true })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Etapas do cadastro", exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.get("product")).toBe("novo");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test("supplier draft keeps its saved address and fields after a reload", async ({ page }) => {
  const email = await accounts.signUp(page, "Supplier saved draft fixture");
  await giveBrand(email, "Supplier saved draft fixture");
  await gotoHydrated(page, "/fornecedor/painel/produtos?product=novo");
  await page.getByRole("button", { name: /2\..*Dados do produto/ }).click();
  const sku = `RESUME-${Date.now()}`;
  await page.getByLabel("Código", { exact: true }).fill(sku);
  await page.getByLabel("Título", { exact: true }).fill("Supplier draft kept after reload");
  await page.getByLabel("Custo (R$)", { exact: true }).fill("12,00");
  await page.getByLabel("Estoque (un.)", { exact: true }).fill("7");
  await expect(page.getByText(/Salvo às/)).toBeVisible();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("product"))
    .toMatch(/^[a-f0-9-]{36}$/);
  await gotoHydrated(page, page.url());
  await page.getByRole("button", { name: /2\..*Dados do produto/ }).click();
  await expect(page.getByLabel("Código", { exact: true })).toHaveValue(sku);
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue(
    "Supplier draft kept after reload",
  );
  expect(
    await database
      .select({ id: supplierProducts.id })
      .from(supplierProducts)
      .where(eq(supplierProducts.sku, sku)),
  ).toHaveLength(1);
});

test("supplier keeps unsaved input when leaving the draft is cancelled", async ({ page }) => {
  const email = await accounts.signUp(page, "Supplier unsaved draft fixture");
  await giveBrand(email, "Supplier unsaved draft fixture");
  await gotoHydrated(page, "/fornecedor/painel/produtos?product=novo");
  await page.getByRole("button", { name: /2\..*Dados do produto/ }).click();
  await page.getByLabel("Título", { exact: true }).fill("Unfinished supplier product");
  let confirmationShown = false;
  page.once("dialog", async (dialog) => {
    confirmationShown = true;
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Produtos", exact: true }).click();
  await expect.poll(() => confirmationShown).toBe(true);
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue(
    "Unfinished supplier product",
  );
});

test("the first save gives the draft an address even with a newer unsaved edit", async ({
  page,
}) => {
  const name = "Supplier draft address fixture";
  await giveBrand(await accounts.signUp(page, name), name);
  await gotoHydrated(page, "/fornecedor/painel/produtos?product=novo");
  const details = page.getByRole("button", { name: /2\..*Dados do produto/ });
  await details.click();
  const sku = `FIRST-SAVE-${Date.now()}`;
  const signals = { posted: () => {}, release: () => {} };
  const posted = new Promise<void>((resolve) => {
    signals.posted = resolve;
  });
  const release = new Promise<void>((resolve) => {
    signals.release = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.postData()?.includes(sku)) {
      signals.posted();
      await release;
    }
    await route.continue();
  });
  const code = page.getByLabel("Código", { exact: true });
  await code.fill(sku);
  try {
    await posted;
    await code.fill("");
  } finally {
    signals.release();
  }
  await expect(page).toHaveURL(/[?&]product=[a-f0-9-]{36}(?:&|$)/);
  await expect(code).toHaveValue("");
  await expect(page.getByText("Ainda não salvo: falta o código do produto")).toBeVisible();

  page.once("dialog", async (dialog) => await dialog.accept());
  await gotoHydrated(page, page.url());
  await details.click();
  await expect(code).toHaveValue(sku);
});

test("fornecedor não usa as rotas de revendedor", async ({ page }) => {
  await accounts.signUp(page, "Ateliê Sem Acesso");

  const response = await page.request.get("/api/financeiro/exportar");

  expect(response.status()).toBe(403);
});

test("revendedor não abre o painel do fornecedor", async ({ page }) => {
  await signIn(page, DEMO_USER);

  await gotoHydrated(page, "/fornecedor/painel");

  await expect(page).toHaveURL(/\/dashboard/);
});
