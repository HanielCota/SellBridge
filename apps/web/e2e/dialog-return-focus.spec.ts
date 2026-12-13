import { expect, test } from "@playwright/test";
import { ADMIN_USER, enableAdminMode, gotoHydrated, signIn } from "./helpers";

test("a dialog opened from state gives focus back to its button when it closes", async ({
  page,
}) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, "/admin/equipe");
  const opener = page.getByRole("button", { name: "Convidar pessoa" }).first();

  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Convidar para a equipe" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
