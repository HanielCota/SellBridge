import { expect, test, type Page } from "@playwright/test";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

/*
 * Regression: same-page navigations keep the scroll, so the next page of a list opened at the
 * bottom, where the reseller had clicked "Próxima", instead of at the top of the new page.
 */
/** Beside the sidebar the page scrolls inside the content panel, not the window. */
function pageScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => window.scrollY + (document.querySelector(".staff-main-panel")?.scrollTop ?? 0),
  );
}

test("trocar de página leva a lista de volta ao topo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/pedidos");
  const pagination = page.getByRole("navigation", { name: "Paginação" });
  const next = pagination.getByRole("button", { name: "Próxima" });
  await next.scrollIntoViewIfNeeded();
  await expect.poll(async () => pageScroll(page)).toBeGreaterThan(200);

  await next.click();

  await expect(pagination.getByRole("button", { name: "Página 2", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect.poll(async () => pageScroll(page)).toBe(0);
});
