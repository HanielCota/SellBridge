import { expect, test } from "@playwright/test";
import { suppliers } from "@sellbridge/database/schema";
import { ADMIN_USER, DEMO_USER, enableAdminMode, gotoHydrated, signIn } from "./helpers";
import { e2eDatabase } from "./database";

test("the dark theme tells the browser, so native controls and scrollbars turn dark", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("sellbridge-theme", "dark"));
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/publicacoes");
  const colorScheme = await page.evaluate(
    () => getComputedStyle(document.documentElement).colorScheme,
  );
  expect(colorScheme).toBe("dark");
});

for (const scheme of ["light", "dark"] as const) {
  test(`a first visit uses the light theme on a device set to ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });

    await gotoHydrated(page, "/login");

    const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    expect(isDark).toBe(false);
  });
}

test("fields are at least 16px on phones, so iOS does not zoom in on focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/publicacoes");
  const search = page.getByRole("searchbox").or(page.getByPlaceholder("Buscar produto")).first();
  const fontSize = await search.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).fontSize),
  );
  expect(fontSize).toBeGreaterThanOrEqual(16);
});

test("the admin supplier form uses the app's own select, never the native one", async ({
  page,
}) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  const database = e2eDatabase();
  const [supplier] = await database.select({ id: suppliers.id }).from(suppliers).limit(1);
  await database.$client.end();
  await gotoHydrated(page, `/admin/fornecedores/${supplier?.id ?? ""}?secao=dados`);
  await expect(page.getByLabel("UF de origem")).toBeVisible();
  await expect(page.locator("select:not([aria-hidden='true'])")).toHaveCount(0);
});

test("a form select opens its list as wide as the field, inside a phone screen", async ({
  page,
}) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  // On a phone the account menu sits inside the menu sheet; the admin mode is turned on first.
  await page.setViewportSize({ width: 375, height: 812 });
  const database = e2eDatabase();
  const [supplier] = await database.select({ id: suppliers.id }).from(suppliers).limit(1);
  await database.$client.end();
  await gotoHydrated(page, `/admin/fornecedores/${supplier?.id ?? ""}?secao=dados`);
  const field = page.getByLabel("Origem", { exact: true });

  await field.click();
  const listbox = page.getByRole("listbox");

  // The list opens with a short zoom from 95%: measured mid-way (a slow CI runner) it read a few
  // pixels off, so both widths are read again until the opening is over.
  await expect
    .poll(async () => {
      const [fieldBox, listBox] = await Promise.all([field.boundingBox(), listbox.boundingBox()]);
      return Math.abs((listBox?.width ?? 0) - (fieldBox?.width ?? 0));
    })
    .toBeLessThanOrEqual(1);
  const list = await listbox.boundingBox();
  expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(375);
});

test("the admin product management origin uses the app's own controls", async ({ page }) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, "/admin/products");

  await page
    .getByRole("navigation", { name: "Origem do produto" })
    .getByRole("link", { name: "Catálogo de fornecedores" })
    .click();

  await expect(page).toHaveURL(/origin=supplier/);
  await expect(page.locator("select:not([aria-hidden='true'])")).toHaveCount(0);
});

test("switching the theme swaps colors at once, with no reveal or fading", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("sellbridge-theme", "dark");
    Reflect.set(window, "viewTransitionCount", 0);
    if (typeof document.startViewTransition !== "function") {
      return;
    }
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (...args: Parameters<typeof original>) => {
      Reflect.set(
        window,
        "viewTransitionCount",
        Number(Reflect.get(window, "viewTransitionCount")) + 1,
      );
      return original(...args);
    };
  });
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/publicacoes");
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Tema escuro", exact: true }).click();
  const afterSwitch = await page.evaluate(() => ({
    isDark: document.documentElement.classList.contains("dark"),
    viewTransitions: Number(Reflect.get(window, "viewTransitionCount")),
    runningTransitions: document
      .getAnimations()
      // The theme switch's knob slides on purpose; only color fades are ruled out here.
      .filter(
        (animation) =>
          animation instanceof CSSTransition &&
          animation.transitionProperty !== "translate" &&
          animation.transitionProperty !== "transform",
      ).length,
  }));
  expect(afterSwitch).toEqual({ isDark: false, viewTransitions: 0, runningTransitions: 0 });
});
