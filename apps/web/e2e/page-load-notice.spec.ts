import { expect, test, type Page } from "@playwright/test";

const SCRIPT_REQUEST =
  /\/(?:@vite|@id|@fs|@react-refresh|src|node_modules|assets)\/|\.(?:[cm]?js|tsx?)(?:\?|$)/;

/** Every script file fails: the server page still shows, but React never takes over. */
async function blockPageScripts(page: Page) {
  await page.route(SCRIPT_REQUEST, async (route) => {
    if (route.request().resourceType() !== "script") return route.continue();
    await route.abort("failed");
  });
}

test("a page whose scripts never start tells the person to reload", async ({ page }) => {
  await page.clock.install();
  await blockPageScripts(page);
  const reported = page.waitForRequest(
    (request) => request.url().endsWith("/api/diagnostics/errors") && request.method() === "POST",
  );

  await page.goto("/login");
  await expect(page.getByLabel("E-mail")).toBeVisible();
  await page.clock.fastForward(10_000);

  const notice = page.getByRole("alert").filter({ hasText: "A página não terminou de carregar" });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("button", { name: "Recarregar a página" })).toBeVisible();
  expect((await reported).postDataJSON()).toMatchObject({ route: "/login" });
});

test("a page that starts normally shows no reload notice", async ({ page }) => {
  await page.clock.install();

  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  await page.clock.fastForward(10_000);

  await expect(page.getByText("A página não terminou de carregar")).toHaveCount(0);
});
