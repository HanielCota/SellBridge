import { expect, test, type Page } from "@playwright/test";
import { fillBillingHolder, gotoHydrated, signUp } from "./helpers";

async function expectSetupActionsInsideCards(page: Page) {
  const checklist = page.getByRole("region", { name: "Prepare sua loja" });
  const cards = checklist.getByRole("listitem");
  await expect(cards).toHaveCount(5);
  const activeCards = cards.filter({ has: page.getByRole("link").or(page.getByRole("button")) });
  await expect(activeCards.first()).toBeVisible();

  for (const width of [390, 768, 1024, 1280, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });

    for (const card of await activeCards.all()) {
      const action = card.getByRole("link").or(card.getByRole("button"));
      const cardBox = await card.boundingBox();
      const actionBox = await action.boundingBox();
      if (cardBox === null || actionBox === null) {
        throw new Error("Missing setup card or action");
      }

      expect(actionBox.x, `action left edge at ${width}px`).toBeGreaterThanOrEqual(cardBox.x - 1);
      expect(actionBox.x + actionBox.width, `action right edge at ${width}px`).toBeLessThanOrEqual(
        cardBox.x + cardBox.width + 1,
      );
      expect(
        await action.evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
        `action text is not clipped at ${width}px`,
      ).toBe(true);
    }
  }
}

test("completed details remain editable while the store setup is unfinished", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, "Editable Setup Customer");
  await fillBillingHolder(page);
  await expect(page).toHaveURL(/\/lojas(?:\?|$)/);
  await gotoHydrated(page, "/dashboard");
  await expectSetupActionsInsideCards(page);
  await page.getByRole("link", { name: "Editar dados", exact: true }).click();
  await expect(page).toHaveURL(/step=details/);
  const name = page.getByLabel("Nome completo", { exact: true });
  const original = await name.inputValue();
  await name.fill("Unsaved Customer Name");
  const beforeUnload = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const closeWarning = await beforeUnload;
  expect(closeWarning.type()).toBe("beforeunload");
  await closeWarning.dismiss();
  await expect(name).toHaveValue("Unsaved Customer Name");

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: "Voltar à Visão geral" }).click();
  await expect(page).toHaveURL(/step=details/);
  await expect(name).toHaveValue("Unsaved Customer Name");

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: "Voltar à Visão geral" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
  await page.getByRole("link", { name: "Editar dados", exact: true }).click();
  await expect(name).toHaveValue(original);

  await name.fill("Saved Customer Name");
  await page.getByRole("button", { name: "Salvar dados", exact: true }).click();
  await expect(page.getByRole("button", { name: "Dados salvos", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Voltar à Visão geral" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
  await page.getByRole("link", { name: "Editar dados", exact: true }).click();
  await expect(name).toHaveValue("Saved Customer Name");
  // The suppliers live on each store: "Meu cadastro" only points to them.
  await gotoHydrated(page, "/onboarding");
  await expect(page.getByRole("heading", { name: "Seus fornecedores", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir Lojas", exact: true })).toBeVisible();
});
