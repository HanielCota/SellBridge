import { expect, test } from "@playwright/test";
import { RESEND_WAIT_IN_MS } from "../src/features/auth/resend-wait";
import { gotoHydrated, SIGN_UP_PASSWORD, signUp, uniqueEmail } from "./helpers";

const CONNECTION_MESSAGE = "Sem conexão. Confira a internet e tente de novo.";

// Regression (29/11/2026, error handling review): these two screens printed the browser's own
// error, so a dropped connection showed "Failed to fetch" in English.
test("reenviar o e-mail sem conexão pede para conferir a internet", async ({ page }) => {
  await page.clock.install();
  await gotoHydrated(page, "/cadastro");
  await page.getByLabel("Nome").fill("Revendedora Sem Conexão");
  await page.getByLabel("E-mail").fill(uniqueEmail("sem-conexao"));
  await page.getByLabel("Senha", { exact: true }).fill(SIGN_UP_PASSWORD);
  await page.getByLabel(/Li e aceito os termos de uso/).check();
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/confirme-seu-email/);
  // The sign-up just sent a link, so "send again" waits a minute first.
  await expect(page.getByRole("button", { name: /Reenviar em \d+ s/ })).toBeDisabled();
  await page.clock.fastForward(RESEND_WAIT_IN_MS + 1000);
  await page.route("**/api/auth/send-verification-email", async (route) =>
    route.abort("internetdisconnected"),
  );

  await page.getByRole("button", { name: "Reenviar e-mail" }).click();

  await expect(page.getByText(CONNECTION_MESSAGE)).toBeVisible();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
});

test("a senha sem conexão pede para conferir a internet", async ({ page }) => {
  await signUp(page, "Revendedora Senha Sem Conexão");
  await page.route("**/api/auth/list-accounts", async (route) =>
    route.abort("internetdisconnected"),
  );

  await gotoHydrated(page, "/configuracoes?secao=seguranca");

  await expect(page.getByText(CONNECTION_MESSAGE)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
});
