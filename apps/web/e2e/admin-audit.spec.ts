import { type Browser, expect, test } from "@playwright/test";
import { supplierProducts, suppliers, user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { ADMIN_USER, DEMO_USER, enableAdminMode, gotoHydrated, signIn, signUp } from "./helpers";
import { e2eDatabase } from "./database";

/* Item 28.b: what the team did, in one trail at /admin/auditoria, for admins only. */
const database = e2eDatabase();
const RUN = Date.now();
const SUPPLIER = `Fornecedor auditoria ${RUN}`;
const PRODUCT = `Produto auditado ${RUN}`;
let supplierId = "";

test.beforeAll(async () => {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: SUPPLIER, niche: "Teste", state: "SP", city: "São Paulo" })
    .returning({ id: suppliers.id });
  supplierId = supplier?.id ?? "";
  await database.insert(supplierProducts).values({
    supplierId,
    sku: `AUD-${RUN}`,
    title: PRODUCT,
    costCents: 1000,
    suggestedPriceCents: 2000,
    stock: 3,
  });
});

test.afterAll(async () => {
  await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  await database.$client.end();
});

async function nameOf(email: string): Promise<string> {
  const [account] = await database
    .select({ name: user.name })
    .from(user)
    .where(eq(user.email, email));
  if (account === undefined) throw new Error(`Conta ${email} não encontrada`);
  return account.name;
}

/** A fresh account given a team role straight in the database. */
async function agentPage(browser: Browser) {
  const context = await browser.newContext({ locale: "pt-BR" });
  const page = await context.newPage();
  const email = await signUp(page, "Atendente Auditoria");
  await database.update(user).set({ role: "agent" }).where(eq(user.email, email));
  return { context, page };
}

test("a desativação de um produto aparece na auditoria do admin", async ({ page }) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, `/admin/fornecedores/${supplierId}?secao=produtos`);
  await page
    .getByRole("row", { name: new RegExp(PRODUCT) })
    .getByRole("button", { name: "Desativar", exact: true })
    .click();
  await expect(page.getByRole("row", { name: new RegExp(PRODUCT) })).toContainText("Desativado");

  // The team's navigation is in the sidebar.
  await page
    .getByRole("region", { name: "Administração" })
    .getByRole("link", { name: "Auditoria" })
    .click();
  await expect(page.getByRole("heading", { name: "Auditoria", level: 1 })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Área da auditoria" })
    // The tab carries how many entries it holds ("Catálogo 3").
    .getByRole("link", { name: /^Catálogo/ })
    .click();
  await expect(page).toHaveURL(/source=catalog/);
  await page.getByLabel("Buscar na auditoria").fill(PRODUCT);
  await expect(page).toHaveURL(/query=/);
  // The trail is a list grouped by day; each entry is one item.
  const row = page.getByRole("listitem").filter({ hasText: PRODUCT });
  await expect(row).toContainText("Desativou o produto");
  // The name the trail shows is whatever the shared database holds for the seeded admin, which
  // other work may have renamed; the seed's "Admin SellBridge" is only the starting value.
  await expect(row).toContainText(await nameOf(ADMIN_USER.email));
});

test("só o admin abre a auditoria: atendente e revendedor ficam de fora", async ({ browser }) => {
  const agent = await agentPage(browser);
  // The role is read on every request: the open session picks it up on the next page load.
  await gotoHydrated(agent.page, "/dashboard");
  await enableAdminMode(agent.page);
  await agent.page.goto("/admin/auditoria");
  await expect(agent.page).toHaveURL(/\/admin\/chamados/);
  // The sidebar shows the agent's destinations and omits Auditoria.
  const teamTabs = agent.page.getByRole("region", { name: "Administração" });
  await expect(teamTabs.getByRole("link", { name: /^Chamados/ })).toBeVisible();
  await expect(teamTabs.getByRole("link", { name: "Auditoria" })).toHaveCount(0);
  await agent.context.close();

  const resellerContext = await browser.newContext({ locale: "pt-BR" });
  const reseller = await resellerContext.newPage();
  await signIn(reseller, DEMO_USER);
  await reseller.goto("/admin/auditoria");
  await expect(reseller).toHaveURL(/\/dashboard/);
  await resellerContext.close();
});
