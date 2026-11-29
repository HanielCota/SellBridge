import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  setPeriod,
  periodButton,
  overviewPeriods,
  setOverviewPeriod,
  DEMO_USER,
  gotoHydrated,
  signIn,
} from "./helpers";

/*
 * Regression: a click that only changed the address search (period tab, store, filter of a
 * page) used the router's default scroll reset, so the page jumped back to the top every time.
 */

/** Beside the sidebar the page scrolls inside the content panel, not the window. */
function scrollY(page: Page): Promise<number> {
  return page.evaluate(
    () => window.scrollY + (document.querySelector(".staff-main-panel")?.scrollTop ?? 0),
  );
}

/**
 * Scrolls the page so the control sits right under the sticky top bar, as if the reseller had
 * read past the header (under the bar, Playwright would scroll by itself to reach it). Returns
 * where the control sits on screen.
 */
async function scrollPast(page: Page, control: Locator): Promise<number> {
  const box = await control.boundingBox();
  const topBar = await page.locator("header.sticky").boundingBox();
  if (box === null || topBar === null) {
    throw new Error("the control or the top bar is not on the page");
  }
  const distance = Math.max(1, Math.floor(box.y - (topBar.y + topBar.height) - 2));
  await page.evaluate((by) => {
    const panel = document.querySelector(".staff-main-panel");
    if (panel !== null && panel.scrollHeight > panel.clientHeight) {
      panel.scrollBy(0, by);
      return;
    }
    window.scrollBy(0, by);
  }, distance);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  return screenTop(control);
}

async function screenTop(control: Locator): Promise<number> {
  const box = await control.boundingBox();
  if (box === null) {
    throw new Error("the control is not on the page");
  }
  return box.y;
}

/**
 * Checked once the new result is on screen. The browser may shift the scroll to keep the content
 * still when text above grows, so what must not move is the control on screen.
 */
async function expectControlInPlace(control: Locator, before: number): Promise<void> {
  await control
    .page()
    .evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  expect(Math.abs((await screenTop(control)) - before)).toBeLessThanOrEqual(2);
  expect(await scrollY(control.page())).toBeGreaterThan(0);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, DEMO_USER);
});

test("trocar o período da visão geral mantém a rolagem da página", async ({ page }) => {
  await gotoHydrated(page, "/dashboard?period=180d");
  const periods = overviewPeriods(page);
  const onScreen = await scrollPast(page, periods);

  await setOverviewPeriod(page, "30 dias");

  await expect(page).toHaveURL(/period=30d/);
  await expect(page.getByText("nos 30 dias anteriores", { exact: false })).toBeVisible();
  await expectControlInPlace(periods, onScreen);
});

test("trocar o período da operação dos pedidos mantém a rolagem da página", async ({ page }) => {
  await gotoHydrated(page, "/pedidos");
  const operations = page.getByRole("region", { name: "Pedidos para enviar" });
  const periods = periodButton(operations);
  const orders = operations.getByRole("list").first();
  await expect(orders).toHaveAttribute("aria-busy", "false");
  const onScreen = await scrollPast(page, periods);

  await setPeriod(page, "6 meses", operations);

  await expect(page).toHaveURL(/period=180d/);
  await expect(orders).toHaveAttribute("aria-busy", "false");
  await expectControlInPlace(periods, onScreen);
});

test("um link do menu abre a outra página no topo", async ({ page }) => {
  await gotoHydrated(page, "/dashboard?period=180d");
  await scrollPast(page, overviewPeriods(page));

  await page.getByRole("navigation").getByRole("link", { name: "Pedidos", exact: true }).click();

  await expect(page).toHaveURL(/\/pedidos/);
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
});
