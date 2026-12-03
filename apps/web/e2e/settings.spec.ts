import { expect, test } from "@playwright/test";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

test("the rail's gear opens the settings, which keep the chosen theme between visits", async ({
  page,
}) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize({ width: 1366, height: 900 });
  await gotoHydrated(page, "/dashboard");

  await page
    .getByRole("complementary", { name: "Menu lateral" })
    .getByRole("link", { name: "Configurações", exact: true })
    .click();
  await expect(page).toHaveURL(/\/configuracoes/);
  await expect(page).toHaveTitle("Configurações | SellBridge");
  // One section at a time: the general one opens first, the menu reaches the others.
  await expect(page.getByRole("heading", { name: "Aparência" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Senha" })).toHaveCount(0);
  const sections = page.getByRole("group", { name: "Seções das configurações" });
  await sections.getByRole("button", { name: /^Segurança/ }).click();
  await expect(page).toHaveURL(/secao=seguranca/);
  await expect(page.getByRole("heading", { name: "Senha" })).toBeVisible();
  await expect(sections.getByRole("button", { name: /^Segurança/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await sections.getByRole("button", { name: /^Geral/ }).click();

  await page.getByText("Escuro", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Escuro" })).toBeChecked();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  await gotoHydrated(page, "/configuracoes");
  await expect(page.getByRole("radio", { name: "Escuro" })).toBeChecked();
  await page.getByRole("radio", { name: "Claro" }).press("Space");
  await expect(page.getByRole("radio", { name: "Claro" })).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("the profile page points to the settings for password and notices", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/perfil");
  await expect(page.getByRole("heading", { name: "Senha" })).toHaveCount(0);
  // The row on the page, not the rail's gear: its name carries what the settings hold.
  await page.getByRole("link", { name: /^Configurações Tema, notificações/ }).click();
  await expect(page).toHaveURL(/\/configuracoes/);
});
