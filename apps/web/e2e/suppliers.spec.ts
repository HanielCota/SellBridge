import { expect, test } from "@playwright/test";
import { saveStarterSupplier } from "@sellbridge/database/repositories";
import { member, suppliers, user } from "@sellbridge/database/schema";
import { and, eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import {
  completeOnboarding,
  DEMO_USER,
  fillBillingAddress,
  gotoHydrated,
  setListFilters,
  signIn,
  signUp,
  testCpf,
} from "./helpers";

const PHONE = "(11) 98765-4321";

const database = e2eDatabase();

test.afterAll(async () => {
  await database.$client.end();
});

/** What "Meu cadastro" saved before 07/12/2026: the supplier of the account's first store. */
async function saveStarterSupplierOf(email: string, supplierName: string): Promise<void> {
  const [account] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email))
    .limit(1);
  const [supplier] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.name, supplierName), eq(suppliers.catalogKind, "supplier")))
    .limit(1);
  if (account === undefined || supplier === undefined) {
    throw new Error(`Conta ou fornecedor de teste não encontrado: ${supplierName}`);
  }
  await saveStarterSupplier(database, account.tenantId, supplier.id);
}

test("the setup guide goes from saved details straight to connecting a store", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signUp(page, "Revendedora Guia de Cadastro");
  await gotoHydrated(page, "/dashboard");
  const guide = page.getByRole("region", { name: "Prepare sua loja" });
  await guide.getByRole("link", { name: "Completar cadastro" }).click();
  await page.getByLabel("CPF").fill(testCpf());
  await page.getByLabel("Telefone com DDD").fill(PHONE);
  await fillBillingAddress(page);
  await page.getByRole("button", { name: "Salvar dados" }).click();

  // The store comes before its supplier (decision of 07/12/2026): no supplier step here.
  await expect(page).toHaveURL(/\/lojas/);
  await expect(page.getByRole("heading", { name: "Conecte sua primeira loja" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Conectar Mercado Livre" })).toBeVisible();
});

test.describe("cadastro do revendedor", () => {
  test("novo usuário informa nome, CPF e telefone e segue para as lojas", async ({ page }) => {
    const cpf = testCpf();
    await signUp(page, "Revendedor Onboarding");
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("heading", { name: "Seus dados", exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Usamos estes dados só para emitir notas fiscais e fazer cobranças. O endereço é o da cobrança: não tem relação com a entrega dos pedidos dos fornecedores. Confira se está tudo certo.",
      ),
    ).toBeVisible();

    // The account name fills the full name; the CPF is checked before saving.
    await expect(page.getByLabel("Nome completo")).toHaveValue("Revendedor Onboarding");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByText("Informe os 11 dígitos do CPF")).toBeVisible();
    // Item 26.a: the phone is asked too.
    await expect(page.getByText("Informe o telefone com DDD", { exact: false })).toBeVisible();
    await page.getByLabel("Telefone com DDD").fill(PHONE);
    await page.getByLabel("CPF").fill("52998224726");
    await expect(page.getByLabel("CPF")).toHaveValue("529.982.247-26");
    await expect(page.getByText("Confira o CPF: os dígitos não batem")).toBeVisible();
    await page.getByLabel("CPF").fill(cpf);
    await fillBillingAddress(page);
    await page.getByRole("button", { name: "Continuar" }).click();

    // After the details the guide sends to the next step: connecting a store.
    await expect(page).toHaveURL(/\/lojas/);
    await gotoHydrated(page, "/onboarding");
    await expect(page.getByRole("heading", { name: "Meu cadastro" })).toBeVisible();
    await expect(page.getByLabel("Nome completo")).toHaveValue("Revendedor Onboarding");
    await expect(page.getByLabel("CPF")).toHaveValue(cpf);
    await expect(page.getByLabel("Telefone com DDD")).toHaveValue(PHONE);
    // The saved address stays hidden until the eye shows it.
    await expect(page.getByTestId("billing-address")).toHaveText("•••, ••• · São Paulo/SP");
    await page.getByRole("button", { name: "Mostrar endereço" }).click();
    await expect(page.getByTestId("billing-address")).toContainText("Avenida Paulista, 1578");
  });

  test("recusa um CPF já usado por outra conta", async ({ page }) => {
    const cpf = testCpf();
    await signUp(page, "Primeira Conta");
    await page.getByLabel("CPF").fill(cpf);
    await page.getByLabel("Telefone com DDD").fill(PHONE);
    await fillBillingAddress(page);
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page).toHaveURL(/\/lojas/);

    await page.context().clearCookies();
    await signUp(page, "Segunda Conta");
    await page.getByLabel("CPF").fill(cpf);
    await page.getByLabel("Telefone com DDD").fill(PHONE);
    await fillBillingAddress(page);
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(
      page.getByText("Este CPF já está cadastrado em outra conta do SellBridge.", { exact: false }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
  });
});

test.describe("busca de fornecedores", () => {
  test("narrows the list to one niche from the filters on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/fornecedores");

    await setListFilters(page, { choose: { Nicho: "Pet" } });

    await expect(page).toHaveURL(/niche=Pet/);
    // The applied niche counts on the "Filtros" button, so the choice stays in sight.
    await expect(page.getByRole("button", { name: /^Filtros/ })).toHaveAccessibleName(/1 ativo$/);
  });

  test("sem endereço, mostra fornecedores de todo o Brasil, sem falar em região", async ({
    page,
  }) => {
    await signUp(page, "Sem Endereço");
    await gotoHydrated(page, "/fornecedores");
    await expect(page).toHaveURL(/\/fornecedores(\?|$)/);
    await expect(page.getByRole("link", { name: "BH Beauty Distribuidora" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toBeVisible();
    await expect(page.getByText(/sua região|seu CEP/)).toHaveCount(0);
  });

  // MVP function 1: the catalog shows only one supplier, the store's (or the starter one).
  test("sem loja, o catálogo pede para conectar uma em vez de mostrar fornecedores", async ({
    page,
  }) => {
    await signUp(page, "Catálogo Sem Fornecedor");
    await gotoHydrated(page, "/catalogo");
    await expect(page).toHaveURL(/\/catalogo/);
    await expect(
      page.getByRole("heading", {
        name: "Conecte uma loja para ver os produtos",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(0);
  });

  // Accounts from before 07/12/2026 picked a supplier in "Meu cadastro"; it still shows.
  test("conta antiga sem loja mostra só o fornecedor inicial, mesmo com outra loja na URL", async ({
    page,
  }) => {
    const email = await signUp(page, "Catálogo Fornecedor Inicial");
    await completeOnboarding(page);
    await saveStarterSupplierOf(email, "BH Beauty Distribuidora");
    await gotoHydrated(page, `/catalogo?store=${crypto.randomUUID()}`);
    await expect(
      page.getByText("Produtos de BH Beauty Distribuidora, o fornecedor que você escolheu.", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Para publicar estes produtos, conecte uma loja primeiro."),
    ).toBeVisible();
    const cards = page.getByRole("article");
    await expect(cards.first()).toBeVisible();
    await expect(cards.filter({ hasNotText: "BH Beauty Distribuidora" })).toHaveCount(0);
  });
});

test.describe("fornecedores e catálogo", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, DEMO_USER);
  });

  test("busca pelo nicho ou pelo produto e filtra pelo nicho", async ({ page }) => {
    await gotoHydrated(page, "/fornecedores");
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toBeVisible();

    const search = page.getByPlaceholder("Buscar nicho ou produto");
    await search.fill("vestido");
    await expect(page).toHaveURL(/query=vestido/);
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toHaveCount(0);

    await search.fill("calcados");
    await expect(
      page.getByRole("link", { name: "Franca Calçados Direto da Fábrica" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toHaveCount(0);

    await search.fill("zzz-inexistente");
    await expect(page.getByText("Nenhum fornecedor com esses filtros")).toBeVisible();

    await search.fill("");
    await setListFilters(page, { choose: { Nicho: "Pet" } });
    await expect(page).toHaveURL(/niche=Pet/);
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toHaveCount(0);
  });

  test("abre o catálogo, filtra por estoque e pagina pela URL", async ({ page }) => {
    await gotoHydrated(page, "/fornecedores");
    await page.getByRole("link", { name: "Ateliê Divinópolis Confecções" }).click();
    await expect(
      page.getByRole("heading", { name: "Ateliê Divinópolis Confecções" }),
    ).toBeVisible();
    // Colours of one model share a card, so the demo supplier fits one page of 12: ask for 6.
    const smallPages = new URL(page.url());
    smallPages.searchParams.set("pageSize", "6");
    await gotoHydrated(page, `${smallPages.pathname}${smallPages.search}`);
    await expect(page.getByRole("textbox", { name: /^Página, de 1 a/ })).toHaveValue("1");

    await setListFilters(page, { toggle: ["Só com estoque"] });
    await expect(page).toHaveURL(/inStock=true/);
    await expect(page.getByRole("button", { name: /^Filtros/ })).toHaveAccessibleName(/1 ativo$/);
    await expect(page.getByText("Esgotado")).toHaveCount(0);

    await page.getByLabel("Buscar produto").fill("vestido");
    await expect(page).toHaveURL(/query=vestido/);
    // The supplier's reviews have their own heading, so look only at the product titles.
    await expect(
      page
        .getByRole("article")
        .getByRole("heading", { level: 2, name: /Vestido/ })
        .first(),
    ).toBeVisible();
  });

  test("mostra um fornecedor de outro estado e pede uma loja dele antes de publicar", async ({
    page,
  }) => {
    // The demo account is in Belo Horizonte and no store of it sells Rio Pet (Rio de Janeiro).
    await gotoHydrated(page, "/fornecedores");
    await page.getByRole("link", { name: "Rio Pet Atacado" }).click();
    await expect(page.getByRole("heading", { name: "Rio Pet Atacado" })).toBeVisible();
    await expect(page.getByText(/não entrega/)).toHaveCount(0);
    await expect(
      page.getByRole("article").getByRole("heading", { level: 2 }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("Para publicar, adicione este fornecedor a uma das suas lojas."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Publicar" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Publicar", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Vender os produtos dele" })).toBeVisible();
  });

  test("filtra fornecedores pelo estado e pela cidade de onde enviam", async ({ page }) => {
    await gotoHydrated(page, "/fornecedores");
    await page.getByRole("button", { name: /^Filtros/ }).click();
    const panel = page.getByRole("dialog").filter({
      has: page.getByRole("button", { name: "Ver resultados" }),
    });
    await panel.getByRole("button", { name: "Estado: " }).click();
    await expect(page.getByRole("option", { name: "Roraima", exact: true })).toBeVisible();
    await page.getByRole("option", { name: "Minas Gerais", exact: true }).click();
    await panel.getByRole("button", { name: "Ver resultados" }).click();
    await expect(page).toHaveURL(/state=MG/);
    await expect(page.getByRole("link", { name: "BH Beauty Distribuidora" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toHaveCount(0);

    await setListFilters(page, { choose: { Cidade: "Divinópolis" } });
    await expect(page.getByRole("link", { name: "Ateliê Divinópolis Confecções" })).toBeVisible();
    await expect(page.getByRole("link", { name: "BH Beauty Distribuidora" })).toHaveCount(0);

    await page.getByPlaceholder("Buscar nicho ou produto").fill("zzz-inexistente");
    await expect(page.getByText("Nenhum fornecedor com esses filtros")).toBeVisible();
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await expect(page.getByRole("link", { name: "Rio Pet Atacado" })).toBeVisible();
  });

  test("leva do fornecedor à conexão de uma loja que vende ele", async ({ page }) => {
    await gotoHydrated(page, "/fornecedores");
    await page.getByRole("link", { name: "Rio Pet Atacado" }).click();
    await page.getByRole("link", { name: "Vender os produtos dele" }).click();
    await expect(page).toHaveURL(/\/lojas/);
    const addStore = page.getByRole("region", { name: "Conectar loja" });
    // The supplier rides along to the new store, so it is not asked again after connecting.
    await expect(addStore.getByRole("link", { name: "Conectar Mercado Livre" })).toHaveAttribute(
      "href",
      /fornecedor=/,
    );
  });

  test("mostra erro amigável para fornecedor inexistente", async ({ page }) => {
    await gotoHydrated(page, "/fornecedores/00000000-0000-4000-8000-000000000000");
    await expect(
      page.getByText("Fornecedor não encontrado. Volte à lista de fornecedores e escolha outro."),
    ).toBeVisible();
  });
});
