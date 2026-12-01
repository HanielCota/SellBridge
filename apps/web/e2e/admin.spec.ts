import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createListingWithTargets, markTargetFailed } from "@sellbridge/database/repositories";
import { member, organization, storeConnections, user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import {
  openSubpage,
  ADMIN_USER,
  enableAdminMode,
  gotoHydrated,
  signIn,
  signUp,
  waitForHydration,
} from "./helpers";
import { e2eDatabase } from "./database";
import { forwardableProduct } from "./catalog-fixtures";

const database = e2eDatabase();

test.afterAll(async () => {
  await database.$client.end();
});

/** Own failed listing: this test also works before any publication spec has run. */
async function customerWithListingIssue(browser: Browser) {
  const customerPage = await browser.newPage();
  const email = await signUp(customerPage, "Customer With Failed Listing");
  await customerPage.close();
  const [customer] = await database
    .select({ userId: user.id, tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  // A product of an active supplier: the listing's issue must be its failure, not the catalog.
  const product = await forwardableProduct(database);
  if (!customer || !product)
    throw new Error("Issue fixture requires a customer and catalog product");
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId: customer.tenantId,
      marketplace: "mock",
      externalShopId: randomUUID(),
      shopName: "Issue fixture store",
    })
    .returning({ id: storeConnections.id });
  if (!store) throw new Error("Issue fixture store was not created");
  const listing = await createListingWithTargets(
    database,
    customer.tenantId,
    {
      supplierProductId: product.id,
      title: "Issue fixture listing",
      description: "Independent fixture for the customer issue queue",
      priceCents: 4990,
    },
    [store.id],
  );
  const targetId = listing.targetIds[0];
  if (!targetId) throw new Error("Issue fixture target was not created");
  await markTargetFailed(database, targetId, "Fixture publication failure", { final: true });
  return {
    email,
    async cleanup() {
      await database.delete(organization).where(eq(organization.id, customer.tenantId));
      await database.delete(user).where(eq(user.id, customer.userId));
    },
  };
}

test("admin edita um cliente, entra como ele e volta", async ({ browser }) => {
  const customerContext = await browser.newContext();
  const customerPage = await customerContext.newPage();
  const email = await signUp(customerPage, "Cliente Painel Admin");
  await customerContext.close();

  const page = await browser.newPage();
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, `/admin/clientes?query=${encodeURIComponent(email)}`);
  // The name opens the quick view in place; the full record is one link away.
  await page.getByRole("button", { name: /^Cliente Painel Admin/ }).click();
  const quickView = page.getByRole("region", { name: "Resumo de Cliente Painel Admin" });
  await expect(quickView.getByText("Primeiros passos", { exact: true })).toBeVisible();
  await quickView.getByRole("link", { name: "Ficha completa" }).click();
  await expect(page.getByRole("heading", { name: "Cliente Painel Admin" })).toBeVisible();

  // Name and e-mail live in the record's "Conta" section.
  await page
    .getByRole("navigation", { name: "Seções da ficha" })
    .getByRole("link", { name: "Conta", exact: true })
    .click();
  await page.getByLabel("Nome", { exact: true }).fill("Cliente Renomeado");
  await page.getByRole("button", { name: "Salvar perfil" }).click();
  await expect(page.getByRole("heading", { name: "Cliente Renomeado" })).toBeVisible();

  await page.getByRole("button", { name: "Entrar como cliente" }).click();
  // Impersonation reloads the document; the banner is server-rendered before React owns it.
  await expect(page.getByText("Você está usando a conta de")).toBeVisible();
  await waitForHydration(page);
  await page.getByRole("button", { name: "Voltar à equipe" }).click();
  await expect(page).toHaveURL(/\/admin\/clientes/);

  // Entering as the customer lands in their timeline.
  await gotoHydrated(page, `/admin/clientes?query=${encodeURIComponent(email)}`);
  await page.getByRole("button", { name: /^Cliente Renomeado/ }).click();
  const renamedView = page.getByRole("region", { name: "Resumo de Cliente Renomeado" });
  await expect(renamedView.getByText("Entrou como o cliente")).toBeVisible();
  await expect(renamedView.getByText("Editou nome ou e-mail")).toBeVisible();
  // The customer's own sign-up counts as a visit; the admin's session as them does not.
  await expect(renamedView.getByText("Último acesso do cliente")).toBeVisible();
});

/** The queues sit over the list and carry their counts ("Comigo 1"), so they are matched by start. */
async function chooseIssueQueue(page: Page, option: RegExp): Promise<void> {
  const queue = page.getByRole("group", { name: "Fila" }).getByRole("button", { name: option });
  await queue.click();
  await expect(queue).toHaveAttribute("aria-pressed", "true");
}

test("admin finds customers by issue and journey", async ({ page, browser }) => {
  const fixture = await customerWithListingIssue(browser);
  try {
    await signIn(page, ADMIN_USER);
    await enableAdminMode(page);
    await gotoHydrated(page, `/admin/clientes?query=${encodeURIComponent(fixture.email)}`);
    const attention = page.getByRole("region", { name: "Quem precisa de ajuda" });
    await expect(attention).toBeVisible();
    await attention.getByRole("link", { name: /Publicações com erro/ }).click();
    await expect(page).toHaveURL(/issue=listings/);

    // The views are entries of the side menu, under Clientes.
    await openSubpage(page, "Pendências");
    await expect(page).toHaveURL(/view=issues/);
    const queue = page.getByRole("region", { name: "Pendências" });
    await expect(queue).toBeVisible();

    // Taking a customer moves it into the admin's own queue; letting it go puts it back. Both
    // live in the row's "more actions" menu.
    await queue
      .getByRole("button", { name: /^Mais ações para / })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Assumir" }).click();
    await expect(page.getByText("Cliente atribuído a você")).toBeVisible();
    await chooseIssueQueue(page, /^Comigo/);
    await expect(queue.getByText("Com você").first()).toBeVisible();
    await queue
      .getByRole("button", { name: /^Mais ações para / })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Devolver para a equipe" }).click();
    await expect(page.getByText("Cliente devolvido para a equipe")).toBeVisible();
    await chooseIssueQueue(page, /^Abertas/);
    await openSubpage(page, "Jornada");
    await expect(page.getByRole("region", { name: "Vendendo" })).toBeVisible();
  } finally {
    await fixture.cleanup();
  }
});

test("revendedor não acessa o painel de clientes", async ({ page }) => {
  await signUp(page, "Revendedor Sem Admin");
  await page.goto("/admin/clientes");
  await expect(page).toHaveURL(/\/dashboard/);
});

test("modo administrador começa desligado e liga as ferramentas de admin", async ({ page }) => {
  await signIn(page, ADMIN_USER);
  await waitForHydration(page);
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  const toggle = page.getByRole("menuitemcheckbox", { name: "Modo administrador" });
  if ((await toggle.getAttribute("aria-checked")) === "true") {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Clientes" })).toHaveCount(0);

  await enableAdminMode(page);
  await expect(page.getByRole("region", { name: "Administração" })).toBeVisible();
  await page.getByRole("link", { name: "Clientes" }).click();
  await expect(page.getByRole("heading", { name: "Clientes" })).toBeVisible();
});

test("revendedor não vê o modo administrador", async ({ page }) => {
  await signUp(page, "Revendedor Sem Toggle");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Modo administrador" })).toHaveCount(0);
});
