import { expect, test, type Locator } from "@playwright/test";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

/*
 * Regression: the next page of a list is taller or shorter than the last one, so after clicking
 * "Próxima" the bar moved away from the pointer and the reseller had to find the buttons again.
 */
async function topOnScreen(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error("pagination bar is not on screen");
  }
  return Math.round(box.y);
}

test("trocar de página mantém a barra de páginas no mesmo lugar da tela", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/pedidos");
  const pagination = page.getByRole("navigation", { name: "Paginação" });
  const next = pagination.getByRole("button", { name: "Próxima" });
  await next.scrollIntoViewIfNeeded();
  const before = await topOnScreen(pagination);

  await next.click();

  await expect(pagination.getByRole("button", { name: "Página 2", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect.poll(async () => Math.abs((await topOnScreen(pagination)) - before)).toBeLessThan(2);
});
