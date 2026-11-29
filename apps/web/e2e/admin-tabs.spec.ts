import { expect, test } from "@playwright/test";
import { ADMIN_USER, enableAdminMode, gotoHydrated, signIn } from "./helpers";

test("marks only the open view in the supplier area tabs", async ({ page }) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, "/admin/fornecedores/analise");

  const tabs = page.getByRole("navigation", { name: "Visões de fornecedores" });
  await expect(tabs.getByRole("link", { name: /Produtos em análise/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
});
