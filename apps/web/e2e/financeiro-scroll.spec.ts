import { expect, test, type Page } from "@playwright/test";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

/*
 * Regression: changing a filter of the statement navigated with the default scroll reset, so
 * the page jumped back to the top while the reseller was reading the statement.
 */
/** Beside the sidebar the page scrolls inside the content panel, not the window. */
function pageScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => window.scrollY + (document.querySelector(".staff-main-panel")?.scrollTop ?? 0),
  );
}

test("trocar o filtro do extrato mantém a rolagem da página", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/financeiro/extrato?period=90d");

  const filters = page.getByRole("button", { name: /^Filtros/ });
  await filters.click();
  const apply = page.getByRole("button", { name: "Ver resultados" });
  const panel = page.getByRole("dialog").filter({ has: apply });
  await panel.getByRole("button", { name: "Cancelados e devolvidos" }).click();
  await page.locator(".staff-main-panel").evaluate((element) => {
    element.scrollTo({ top: 200 });
  });
  await expect.poll(async () => pageScroll(page)).toBeGreaterThan(150);
  const scrolledTo = await pageScroll(page);

  await apply.click();
  await expect(page).toHaveURL(/stage=issue/);
  await expect(filters).toHaveAccessibleName(/1 ativo$/);
  // The list below may shrink; the page must not be sent back to the top.
  await expect.poll(async () => pageScroll(page)).toBeGreaterThan(Math.min(scrolledTo, 300) - 1);
});
