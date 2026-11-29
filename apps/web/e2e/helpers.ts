import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { requireEnvironmentVariable } from "./environment";
import { e2eDatabase } from "./database";

const database = e2eDatabase();

/** Marks the account's e-mail as confirmed, as opening the link sent on sign-up would. */
export async function confirmEmail(email: string): Promise<void> {
  await database.update(user).set({ emailVerified: true }).where(eq(user.email, email));
}

/**
 * Turns a fresh sign-up into an account from before the confirmation rule: it signs in without
 * confirming and keeps the "Confirme seu e-mail" step of the setup.
 */
export async function makeAccountPredateConfirmation(email: string): Promise<void> {
  await database
    .update(user)
    .set({ emailConfirmationRequired: false })
    .where(eq(user.email, email));
}

/**
 * Whether React owns every control on the page. Runs in the browser, so it stays self-contained.
 * Links are left out: text rendered from HTML can hold some React never sees. A page React does
 * not render at all (the fake marketplace consent) has nothing to wait for.
 */
export function controlsOwnedByReact(): boolean {
  const controls = document.querySelectorAll("button, input, select, textarea");
  const [pageIsReact = false, ...controlsOwned] = [document.documentElement, ...controls].map(
    (element) => Object.keys(element).some((key) => key.startsWith("__reactFiber$")),
  );
  return pageIsReact ? controlsOwned.every(Boolean) : true;
}

/**
 * Waits until React has hydrated the current document. Needed after any full page load:
 * before hydration a click submits the form natively and the page just reloads.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  // The root's flag goes up when the root commits, but React may hydrate the page under it in a
  // later pass; on a slow machine a click in between is dropped. Wait for the page too.
  await page.waitForFunction(controlsOwnedByReact);
}

/** Opens a page and waits until React has hydrated it, so typed values are not reset. */
export async function gotoHydrated(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "networkidle" });
  await waitForHydration(page);
}

/** The orders list's button on each row: it names the next step of a paid order not sent yet. */
export const OPEN_ORDER_BUTTON = /^(Abrir pedido|Enviar ao fornecedor|Preparar o envio)$/;

/**
 * Fills one field of the forward form's address. The state is picked from its list by its code
 * ("SP"); every other field is typed.
 */
export async function fillAddressField(form: Locator, label: string, value: string) {
  if (label === "Estado") {
    await form.getByLabel("Estado", { exact: true }).click();
    // Each option reads "São Paulo SP": the code closes its name.
    await form
      .page()
      .getByRole("option", { name: new RegExp(`\\b${value}$`) })
      .click();
    return;
  }
  await form.getByLabel(label, { exact: true }).fill(value);
}

export const DEMO_USER = {
  email: "demo@sellbridge.local",
  password: requireEnvironmentVariable("SEED_DEMO_PASSWORD"),
} as const;
export const ADMIN_USER = {
  email: "admin@sellbridge.local",
  password: requireEnvironmentVariable("SEED_ADMIN_PASSWORD"),
} as const;

export async function signIn(page: Page, credentials: { email: string; password: string }) {
  await gotoHydrated(page, "/login");
  await page.getByLabel("E-mail").fill(credentials.email);
  await page.getByLabel("Senha", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await acceptTermsIfAsked(page);
}

/**
 * Accounts created outside /cadastro (seed, database fixtures) have not accepted the terms yet:
 * the app asks once on the first page (item 26.a).
 */
export async function acceptTermsIfAsked(page: Page): Promise<void> {
  // Settle on the terms page or a page of the app before deciding (client-side redirects).
  const terms = page.getByRole("heading", { name: "Antes de continuar" });
  // On phones the account sits inside the menu sheet; its button is what the header shows.
  const app = page
    .getByRole("button", { name: "Menu do usuário" })
    .or(page.getByRole("button", { name: "Abrir menu", exact: true }));
  await expect(terms.or(app).first()).toBeVisible();
  if (!(await terms.isVisible())) {
    return;
  }
  await waitForHydration(page);
  await page.getByLabel(/Li e aceito os termos de uso/).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).not.toHaveURL(/\/aceitar-termos/);
}

export function uniqueEmail(prefix = "e2e"): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10_000)}@sellbridge.test`;
}

/** The password every account made by `signUp` gets, for signing in again. */
export const SIGN_UP_PASSWORD = "senha-segura-123";

/** Fills and sends a sign-up page; the account waits for its e-mail on "Confira seu e-mail". */
async function submitSignUp(page: Page, path: string, input: { name: string; email: string }) {
  await gotoHydrated(page, path);
  await page.getByLabel("Nome").fill(input.name);
  await page.getByLabel("E-mail").fill(input.email);
  await page.getByLabel("Senha", { exact: true }).fill(SIGN_UP_PASSWORD);
  await page.getByLabel(/Li e aceito os termos de uso/).check();
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page).toHaveURL(/\/confirme-seu-email/);
}

/**
 * Signs a just-created account in through the setup, as opening the confirmation link does. The
 * setup may send it on (a new supplier goes to its brand page), so this only waits to leave /login.
 */
export async function enterNewAccount(page: Page, email: string): Promise<void> {
  await gotoHydrated(page, "/login?redirect=/onboarding");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(SIGN_UP_PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * Creates an account through /cadastro and enters it on the setup with the e-mail confirmed, since
 * a new store waits for it (item 26.b). `confirm: false` gives an account from before the
 * confirmation rule instead: signed in with the e-mail still pending.
 */
export async function signUp(
  page: Page,
  name: string,
  options: { confirm?: boolean } = {},
): Promise<string> {
  const email = uniqueEmail();
  await submitSignUp(page, "/cadastro", { name, email });
  if (options.confirm === false) {
    await makeAccountPredateConfirmation(email);
  }
  if (options.confirm !== false) {
    await confirmEmail(email);
  }
  await enterNewAccount(page, email);
  return email;
}

/** Creates a confirmed account through /cadastro/fornecedor, which opens on "Quero fornecer". */
export async function signUpAsSupplier(page: Page, name: string): Promise<string> {
  const email = uniqueEmail("fornecedor");
  await submitSignUp(page, "/cadastro/fornecedor", { name, email });
  await confirmEmail(email);
  await enterNewAccount(page, email);
  return email;
}

function cpfCheckDigit(digits: readonly number[]): number {
  const weightedSum = digits.reduce(
    (sum, digit, index) => sum + digit * (digits.length + 1 - index),
    0,
  );
  const remainder = (weightedSum * 10) % 11;
  return remainder === 10 ? 0 : remainder;
}

/**
 * A random CPF with valid check digits, formatted as typed (000.000.000-00). Each account needs
 * its own: the same CPF is refused on a second account.
 */
export function testCpf(): string {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const first = cpfCheckDigit(base);
  const digits = [...base, first, cpfCheckDigit([...base, first])].join("");
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/** The billing address of the first onboarding step, typed by hand (no CEP lookup yet). */
export async function fillBillingAddress(page: Page) {
  await page.getByLabel("CEP").fill("01310100");
  await page.getByLabel("Rua").fill("Avenida Paulista");
  await page.getByLabel("Número").fill("1578");
  await page.getByLabel("Bairro").fill("Bela Vista");
  await page.getByLabel("Estado").click();
  await page.getByRole("option", { name: "São Paulo" }).click();
  await page.getByLabel("Cidade").fill("São Paulo");
}

/**
 * The billing address from its CEP, the way a company fills it: the CEP lookup (answered here,
 * never by ViaCEP) brings the city with the IBGE code its NF-e needs.
 */
export async function fillBillingAddressFromCep(page: Page) {
  await page.route("https://viacep.com.br/ws/01310100/json/", async (route) => {
    await route.fulfill({
      json: {
        cep: "01310-100",
        logradouro: "Avenida Paulista",
        bairro: "Bela Vista",
        localidade: "São Paulo",
        uf: "SP",
        ibge: "3550308",
      },
    });
  });
  await page.getByLabel("CEP").fill("01310100");
  await expect(page.getByLabel("Rua")).toHaveValue("Avenida Paulista");
  await page.getByLabel("Número").fill("1578");
}

/** First onboarding step: full name, a fresh CPF, the phone and the billing address. */
/** "O que você vende" on the brand page: a catalog category from the list. */
export async function pickBrandNiche(page: Page, category: string): Promise<void> {
  await page.getByRole("combobox", { name: "O que você vende" }).click();
  await page.getByRole("option", { name: category, exact: true }).click();
}

export async function fillBillingHolder(page: Page, fullName = "Revendedor Teste Silva") {
  await page.getByLabel("Nome completo").fill(fullName);
  await page.getByLabel("CPF").fill(testCpf());
  await page.getByLabel("Telefone com DDD").fill("(11) 98765-4321");
  await fillBillingAddress(page);
  await page.getByRole("button", { name: "Continuar" }).click();
}

/** Picks a supplier in the onboarding picker: search by name, then choose its card. */
export async function pickSupplier(page: Page, supplierName: string): Promise<void> {
  await page.getByLabel("Buscar fornecedor por nome, nicho ou produto").fill(supplierName);
  await page
    .getByRole("radiogroup", { name: "Fornecedores" })
    .getByText(supplierName, { exact: true })
    .click();
  await expect(page.getByRole("radio", { name: new RegExp(supplierName) })).toBeChecked();
}

/**
 * Fills the first-visit onboarding: holder step (name and a fresh CPF), then the supplier of the
 * first shop, and continues.
 */
export async function completeOnboarding(
  page: Page,
  supplierName = "BH Beauty Distribuidora",
): Promise<void> {
  await fillBillingHolder(page);
  await expect(page.getByText("Etapa 2 de 2 · Fornecedor")).toBeVisible();
  await pickSupplier(page, supplierName);
  await page.getByRole("button", { name: "Salvar fornecedor" }).click();
}

/**
 * Lists the buttons and links on the page whose accessible name leaves out the text they show
 * (axe "label-content-name-mismatch": experimental in 4.13, so run by name; on by default in
 * 4.14). Voice control users click by what they read.
 */
export async function labelContentMismatches(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .withRules(["label-content-name-mismatch"])
    .analyze();
  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => node.html.slice(0, 160)),
  );
}

/** Turns on admin mode from the profile menu (team accounts only; it is off by default). */
export async function enableAdminMode(page: Page): Promise<void> {
  // The menu only opens once React owns the page; callers may arrive from a full page load.
  await waitForHydration(page);
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  // Admins see "Modo administrador"; agents and supervisors, "Modo equipe".
  const toggle = page.getByRole("menuitemcheckbox", { name: /^Modo (administrador|equipe)$/ });
  if ((await toggle.getAttribute("aria-checked")) !== "true") {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  }
  await page.keyboard.press("Escape");
  // The sidebar's rail opens one area at a time; the team's sits behind its own entry.
  const administration = page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("button", { name: "Administração", exact: true });
  const section = page.getByRole("region", { name: "Administração", exact: true });
  // A team member with no business has that area alone, open and with no entry to press.
  await expect(section.or(administration).first()).toBeVisible();
  if (
    (await administration.count()) > 0 &&
    (await administration.getAttribute("aria-pressed")) === "false"
  ) {
    await administration.click();
  }
  await expect(section).toBeVisible();
  // Every team role sees the support inbox; customer accounts are for admins only.
  await expect(page.getByRole("link", { name: "Chamados" })).toBeVisible();
}

/**
 * Answers every CEP lookup with "not found", so a typed test address is never replaced by
 * whatever ViaCEP knows about that CEP (and no test depends on reaching it).
 */
export async function stubCepNotFound(page: Page): Promise<void> {
  await page.route("https://viacep.com.br/ws/**", async (route) => {
    await route.fulfill({ json: { erro: true } });
  });
}
