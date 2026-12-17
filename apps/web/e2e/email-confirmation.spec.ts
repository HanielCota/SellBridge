import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { createEmailVerificationToken } from "better-auth/api";
import { requireEnvironmentVariable } from "./environment";
import { RESEND_WAIT_IN_MS } from "../src/features/auth/resend-wait";
import { CONFIRMATION_PASSWORD_NOTICE } from "../src/features/auth/confirmation-landing";
import { gotoHydrated, SIGN_UP_PASSWORD, uniqueEmail } from "./helpers";

/** The link of the confirmation e-mail, signed like the one the server sends. */
async function confirmationLink(email: string): Promise<string> {
  const token = await createEmailVerificationToken(
    requireEnvironmentVariable("BETTER_AUTH_SECRET"),
    email,
  );
  const callbackURL = "/login?emailConfirmado=true&redirect=%2Fonboarding";
  return `/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent(callbackURL)}`;
}

async function sessionUserId(request: APIRequestContext): Promise<string | null> {
  const response = await request.get("/api/auth/get-session");
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null || !("user" in body)) {
    return null;
  }
  const { user } = body;
  if (typeof user !== "object" || user === null || !("id" in user)) {
    return null;
  }
  return typeof user.id === "string" ? user.id : null;
}

async function fillLogin(page: Page, email: string, password: string) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

test("a conta nova só entra depois de abrir o link de confirmação", async ({ page }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("confirmar");
  await page.clock.install();
  await gotoHydrated(page, "/cadastro");
  await page.getByLabel("Nome").fill("Revendedora Confirmação");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(SIGN_UP_PASSWORD);
  await page.getByLabel(/Li e aceito os termos de uso/).check();
  await page.getByRole("button", { name: "Criar conta" }).click();

  await expect(page).toHaveURL(/\/confirme-seu-email$/);
  await expect(page.getByRole("heading", { name: "Confira seu e-mail" })).toBeVisible();
  // The link opens no session (auth.ts): the page must not promise the person goes straight in.
  await expect(page.getByText("Depois, é só entrar com seu e-mail e senha.")).toBeVisible();
  await expect(page.getByText("Você entra direto")).toHaveCount(0);
  await expect(page.getByText(email)).toBeVisible();
  // The sign-up just sent a link, so "send again" waits a minute first.
  await expect(page.getByRole("button", { name: /Reenviar em \d+ s/ })).toBeDisabled();
  await page.clock.fastForward(RESEND_WAIT_IN_MS + 1000);
  await page.getByRole("button", { name: "Reenviar e-mail" }).click();
  await expect(
    page.getByText("Enviamos um novo link. Confira sua caixa de entrada."),
  ).toBeVisible();

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);

  await gotoHydrated(page, "/login");
  await fillLogin(page, email, "senha-errada-123");
  await expect(page.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await expect(page.getByText("Falta confirmar seu e-mail")).toHaveCount(0);

  await fillLogin(page, email, SIGN_UP_PASSWORD);
  const notice = page.getByRole("status").filter({ hasText: "Falta confirmar seu e-mail" });
  await expect(notice).toBeVisible();
  await expect(notice.getByText(email)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);

  await gotoHydrated(page, await confirmationLink(email));
  await expect(page).toHaveURL(/\/login\?/);
  await expect(page.getByText(CONFIRMATION_PASSWORD_NOTICE)).toBeVisible();
  const landing = new URL(page.url());
  expect(landing.searchParams.get("confirmacao")).toBe("true");
  expect(landing.searchParams.has("token")).toBe(false);

  await fillLogin(page, email, SIGN_UP_PASSWORD);
  await expect(page).toHaveURL(/^[^?]*\/onboarding(?:[?#]|$)/);
  await expect(page.getByRole("heading", { name: "Seus dados", exact: true })).toBeVisible();
});

test("o link de confirmação não abre sessão para quem o abre", async ({ browser, request }) => {
  const email = uniqueEmail("pre-cadastro");
  const signUp = await request.post("/api/auth/sign-up/email", {
    data: {
      name: "Fulano Teste",
      email,
      password: SIGN_UP_PASSWORD,
      acceptedTermsVersion: TERMS_VERSION,
    },
  });
  expect(signUp.ok()).toBe(true);
  const opener = await browser.newContext();

  const opened = await opener.request.get(await confirmationLink(email), { maxRedirects: 0 });

  expect(opened.status()).toBe(302);
  expect(await sessionUserId(opener.request)).toBeNull();
  await opener.close();
});

test("quem cadastrou o e-mail de outra pessoa não entra depois que a dona abre o link", async ({
  browser,
  request,
}) => {
  const email = uniqueEmail("pre-cadastro-senha");
  const signUp = await request.post("/api/auth/sign-up/email", {
    data: {
      name: "Fulano Teste",
      email,
      password: SIGN_UP_PASSWORD,
      acceptedTermsVersion: TERMS_VERSION,
    },
  });
  expect(signUp.ok()).toBe(true);
  const owner = await browser.newContext();
  const ownerPage = await owner.newPage();
  await gotoHydrated(ownerPage, await confirmationLink(email));
  await expect(ownerPage).toHaveURL(/\/login\?/);
  await owner.close();

  const signIn = await request.post("/api/auth/sign-in/email", {
    data: { email, password: SIGN_UP_PASSWORD },
  });

  expect(signIn.ok()).toBe(false);
  expect(await sessionUserId(request)).toBeNull();
});
