import { type Browser, expect, type Response, test } from "@playwright/test";
import { user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { ADMIN_USER, DEMO_USER, enableAdminMode, gotoHydrated, signIn, signUp } from "./helpers";
import { e2eDatabase } from "./database";

/* What changed in SellBridge, at /admin/novidades, for admins only. */
const database = e2eDatabase();
const NEWS_PAGE_ENTRY = "Nova aba Novidades na área da equipe";

test.afterAll(async () => {
  await database.$client.end();
});

/** A fresh account given the agent team role straight in the database. */
async function agentPage(browser: Browser) {
  const context = await browser.newContext({ locale: "pt-BR" });
  const page = await context.newPage();
  const email = await signUp(page, "Atendente Novidades");
  await database.update(user).set({ role: "agent" }).where(eq(user.email, email));
  return { context, page };
}

/** The admin opens Novidades from the sidebar; returns the address the list was read from. */
async function openNewsAsAdmin(browser: Browser): Promise<string> {
  const context = await browser.newContext({ locale: "pt-BR" });
  const page = await context.newPage();
  const listResponses: Response[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/_serverFn/")) listResponses.push(response);
  });
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await page
    .getByRole("region", { name: "Administração" })
    .getByRole("link", { name: "Novidades" })
    .click();

  await expect(page.getByRole("heading", { name: "Novidades", level: 1 })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: NEWS_PAGE_ENTRY })).toBeVisible();
  let listUrl = "";
  for (const response of listResponses) {
    const body = await response.text().catch(() => "");
    if (body.includes(NEWS_PAGE_ENTRY)) listUrl = response.url();
  }
  await context.close();
  expect(listUrl).not.toBe("");
  return listUrl;
}

test("só o admin vê as novidades: atendente e revendedor ficam de fora", async ({ browser }) => {
  const listUrl = await openNewsAsAdmin(browser);

  const agent = await agentPage(browser);
  // The role is read on every request: the open session picks it up on the next page load.
  await gotoHydrated(agent.page, "/dashboard");
  await enableAdminMode(agent.page);
  await agent.page.goto("/admin/novidades");
  await expect(agent.page).toHaveURL(/\/admin\/chamados/);
  const teamTabs = agent.page.getByRole("region", { name: "Administração" });
  await expect(teamTabs.getByRole("link", { name: /^Chamados/ })).toBeVisible();
  await expect(teamTabs.getByRole("link", { name: "Novidades" })).toHaveCount(0);
  // The server refuses the list itself, not only the page.
  const agentRead = await agent.context.request.get(listUrl);
  expect(agentRead.ok()).toBe(false);
  expect(await agentRead.text()).not.toContain(NEWS_PAGE_ENTRY);
  await agent.context.close();

  const resellerContext = await browser.newContext({ locale: "pt-BR" });
  const reseller = await resellerContext.newPage();
  await signIn(reseller, DEMO_USER);
  await reseller.goto("/admin/novidades");
  await expect(reseller).toHaveURL(/\/dashboard/);
  const resellerRead = await resellerContext.request.get(listUrl);
  expect(await resellerRead.text()).not.toContain(NEWS_PAGE_ENTRY);
  await resellerContext.close();
});
