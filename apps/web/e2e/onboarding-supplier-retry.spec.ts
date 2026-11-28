import { expect, test } from "@playwright/test";
import { completeOnboarding, fillBillingHolder, gotoHydrated, signUp } from "./helpers";

function isSetupProgressCall(url: URL): boolean {
  const id = url.pathname.split("/_serverFn/")[1];
  if (id === undefined) return false;
  return Buffer.from(id, "base64url").toString("utf8").includes("getSetupProgress");
}

test("the supplier step offers a retry when the next step fails after saving", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, "Supplier Retry Customer");
  await completeOnboarding(page);
  await expect(page).toHaveURL(/\/lojas(?:\?|$)/);
  await gotoHydrated(page, "/onboarding?step=supplier");
  // The save goes through; reading the setup progress for the next step fails (a dropped
  // connection). Dev server function ids are base64url JSON naming the export.
  await page.route(isSetupProgressCall, (route) => route.abort("failed"));

  await page.getByRole("button", { name: "Salvar fornecedor" }).click();

  const retry = page.getByRole("button", { name: "Tentar de novo" });
  await expect(retry).toBeEnabled();
  await expect(
    page.getByText("Seu fornecedor foi salvo, mas a próxima etapa não abriu"),
  ).toBeVisible();
  await page.unroute(isSetupProgressCall);
  await retry.click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
});

test("saving without a choice says to pick a supplier", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, "Supplier Choice Customer");
  await fillBillingHolder(page);
  await expect(page.getByText("Etapa 2 de 2 · Fornecedor")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Fornecedores" })).toBeVisible();

  await page.getByRole("button", { name: "Salvar fornecedor" }).click();

  await expect(page.getByText("Escolha um fornecedor na lista para continuar.")).toBeVisible();
});

test("clearing a search that found one supplier does not choose it", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, "Supplier Search Customer");
  await fillBillingHolder(page);
  const search = page.getByLabel("Buscar fornecedor por nome, nicho ou produto");
  const options = page.getByRole("radiogroup", { name: "Fornecedores" }).getByRole("radio");
  await search.fill("BH Beauty Distribuidora");
  await expect(options).toHaveCount(1);

  await search.fill("");

  await expect.poll(() => options.count()).toBeGreaterThan(1);
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
});
