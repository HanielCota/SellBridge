import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { orders, organization, suppliers } from "@sellbridge/database/schema";
import { and, eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import {
  ADMIN_USER,
  DEMO_USER,
  enableAdminMode,
  gotoHydrated,
  labelContentMismatches,
  signIn,
  waitForHydration,
} from "./helpers";

const APP_PAGES = [
  "/dashboard",
  "/catalogo",
  "/publicacoes",
  "/pedidos",
  "/fornecedores",
  "/lojas",
  "/financeiro",
  "/financeiro/extrato",
  "/suporte",
  "/perfil",
  "/configuracoes",
  "/onboarding",
];

/** Team pages, opened as the admin in admin mode. */
const TEAM_PAGES = ["/admin/auditoria", "/admin/problemas"];

/**
 * Lets the page settle before axe reads colors: a row still fading in reads as low contrast. A
 * card with its own query (like "Para hoje") shows a skeleton first and animates its rows in once
 * the data arrives, after the first entrance animations are done. So loading placeholders must be
 * gone, and two passes in a row must find no running animation.
 */
async function waitForEntranceMotion(page: Page): Promise<void> {
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  await page.evaluate(async () => {
    let quietPasses = 0;
    while (quietPasses < 2) {
      // Only running ones: a finished animation that keeps its end state (fill "forwards" or
      // "both") stays listed, and a paused one never finishes, so either would loop forever.
      const running = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().endTime !== Infinity,
        );
      quietPasses = running.length === 0 ? quietPasses + 1 : 0;
      await Promise.allSettled(running.map((animation) => animation.finished));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
}

async function violations(page: Page): Promise<string[]> {
  await waitForEntranceMotion(page);
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => `${node.html.slice(0, 120)} → ${node.failureSummary ?? ""}`).join(" | ")}`,
  );
}

async function checkPage(page: Page, path: string, rule: string) {
  await gotoHydrated(page, path);
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(page.locator("main h1")).toBeVisible();
  await waitForEntranceMotion(page);
  const results = await new AxeBuilder({ page }).withRules([rule]).analyze();
  expect(results.violations, path).toEqual([]);
}

async function catalogSupplierId() {
  const database = e2eDatabase();
  try {
    const [supplier] = await database
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(eq(suppliers.name, "Brás Atacado Masculino"));
    if (!supplier) throw new Error("Missing catalog supplier fixture");
    return supplier.id;
  } finally {
    await database.$client.end();
  }
}

test.describe("mobile catalog and status accessibility", () => {
  test.use({ viewport: { width: 390, height: 900 }, reducedMotion: "reduce" });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("sellbridge-theme", "light"));
  });

  test("supplier product warnings, import steps and the sales chart", async ({ page }) => {
    await signIn(page, { email: "fornecedor@sellbridge.local", password: DEMO_USER.password });
    await checkPage(page, "/fornecedor/painel/produtos", "color-contrast");
    await checkPage(page, "/fornecedor/painel/importar", "heading-order");
    await expect(page.getByRole("heading", { level: 2, name: "Baixe o modelo" })).toBeVisible();
    await checkPage(page, "/fornecedor/painel/relatorio", "role-img-alt");
  });

  test("team connection statuses and supplier actions", async ({ page }) => {
    await signIn(page, ADMIN_USER);
    await checkPage(page, "/admin/conexoes", "color-contrast");
    await checkPage(page, `/admin/fornecedores/${await catalogSupplierId()}`, "color-contrast");
  });

  test("seller product headings and label warnings", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await checkPage(page, `/fornecedores/${await catalogSupplierId()}`, "heading-order");
    const database = e2eDatabase();
    try {
      const [order] = await database
        .select({ id: orders.id })
        .from(orders)
        .innerJoin(organization, eq(organization.id, orders.tenantId))
        .where(
          and(
            eq(organization.slug, "ana-revendedora-demo"),
            eq(orders.externalOrderId, "MOCK-ORD-000001"),
          ),
        );
      if (!order) throw new Error("Missing order fixture");
      await checkPage(page, `/pedidos/${order.id}`, "color-contrast");
    } finally {
      await database.$client.end();
    }
  });
});

for (const theme of ["dark", "light"] as const) {
  test(`páginas sem problemas de acessibilidade no tema ${theme === "dark" ? "escuro" : "claro"}`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.addInitScript((value) => localStorage.setItem("sellbridge-theme", value), theme);
    await gotoHydrated(page, "/login");
    expect(await violations(page), "/login").toEqual([]);
    await signIn(page, DEMO_USER);
    for (const path of APP_PAGES) {
      await gotoHydrated(page, path);
      expect(await violations(page), path).toEqual([]);
    }
    // Follow the order link by keyboard so a click cannot hover an unrelated control on the next page.
    await gotoHydrated(page, "/pedidos");
    await page.locator('a[href^="/pedidos/"]').first().press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: /^Pedido / })).toBeVisible();
    await waitForHydration(page);
    expect(await violations(page), "/pedidos/$orderId").toEqual([]);
  });
}

/**
 * Runs "label-content-name-mismatch" (see `labelContentMismatches`) on every page. The demo seed
 * has more than nine unread support replies, so the support badge shows "9+". Every page is
 * checked before failing, so one run lists every mismatch.
 */
async function nameMismatches(page: Page, paths: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const path of paths) {
    await gotoHydrated(page, path);
    for (const html of await labelContentMismatches(page)) {
      found.push(`${path}: ${html}`);
    }
  }
  return found;
}

test("nomes acessíveis contêm o texto que aparece na tela", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await signIn(page, DEMO_USER);
  expect(await nameMismatches(page, APP_PAGES)).toEqual([]);

  const context = await browser.newContext();
  const admin = await context.newPage();
  await signIn(admin, ADMIN_USER);
  await enableAdminMode(admin);
  expect(await nameMismatches(admin, TEAM_PAGES)).toEqual([]);
  await context.close();
});

for (const theme of ["dark", "light"] as const) {
  test(`páginas da equipe sem problemas de acessibilidade no tema ${theme === "dark" ? "escuro" : "claro"}`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem("sellbridge-theme", value), theme);
    await signIn(page, ADMIN_USER);
    await enableAdminMode(page);
    for (const path of TEAM_PAGES) {
      await gotoHydrated(page, path);
      expect(await violations(page), path).toEqual([]);
    }
  });
}
