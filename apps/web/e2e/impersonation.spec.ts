import { expect, test } from "@playwright/test";
import { user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import {
  ADMIN_USER,
  enableAdminMode,
  gotoHydrated,
  openDeveloperArea,
  signIn,
  signUp,
  uniqueEmail,
  waitForHydration,
} from "./helpers";
import { e2eDatabase } from "./database";

const database = e2eDatabase();

test.afterAll(async () => {
  await database.$client.end();
});

/** A fresh reseller whose e-mail is already confirmed, as most real accounts are. */
async function verifiedCustomer(browser: import("@playwright/test").Browser, name: string) {
  const page = await browser.newPage();
  const email = await signUp(page, name);
  await page.close();
  const [row] = await database
    .update(user)
    .set({ emailVerified: true })
    .where(eq(user.email, email))
    .returning({ id: user.id });
  if (!row) throw new Error("cliente de teste não criado");
  return { id: row.id, email };
}

test("o admin dentro da conta do cliente: o que pode fazer e o que fica registrado", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const customer = await verifiedCustomer(browser, "Cliente Acesso Assistido");
  const page = await browser.newPage();
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, `/admin/clientes/${customer.id}`);

  await page.getByRole("button", { name: "Entrar como cliente" }).click();
  const banner = page.getByRole("complementary", { name: "Acesso como cliente" });
  await expect(banner).toContainText("até");
  await expect(banner).toContainText("Só fica bloqueado o que fala em nome do cliente");
  await waitForHydration(page);

  await gotoHydrated(page, "/integracoes");
  await openDeveloperArea(page);
  // Keys, stores and the rest of the account are the visit's to fix; tickets stay the customer's.
  await page.getByRole("button", { name: "Nova chave" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Nova chave de API" });
  await dialog.getByLabel("Nome da chave").fill("Chave da visita");
  await dialog.getByRole("button", { name: "Criar chave" }).click();
  const created = page.getByRole("dialog", { name: "Chave criada" });
  await created.getByRole("button", { name: "Já guardei a chave" }).click();
  await expect(page.getByRole("listitem", { name: "Chave da visita" })).toBeVisible();

  await gotoHydrated(page, "/lojas");
  await expect(page.getByText("Indisponível durante o acesso como cliente")).toHaveCount(0);

  await banner.getByRole("button", { name: "Voltar à equipe" }).click();
  await expect(page).toHaveURL(/\/admin\/clientes/);
  await gotoHydrated(page, `/admin/clientes/${customer.id}?secao=historico`);
  await expect(page.getByText("Saiu da conta do cliente")).toBeVisible();
  await expect(page.getByText("Criou uma chave de API")).toBeVisible();

  // A new address loses the confirmed mark until its owner opens the link.
  const sections = page.getByRole("navigation", { name: "Seções da ficha" });
  await sections.getByRole("link", { name: "Conta", exact: true }).click();
  await page.getByLabel("E-mail", { exact: true }).fill(uniqueEmail("trocado"));
  await page.getByRole("button", { name: "Salvar perfil" }).click();
  await expect(
    page.getByRole("list", { name: "Controles de acesso" }).getByText("E-mail não confirmado"),
  ).toBeVisible();
  await sections.getByRole("link", { name: "Histórico", exact: true }).click();
  await expect(page.getByText("Trocou o e-mail")).toBeVisible();
  const [row] = await database
    .select({ emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, customer.id));
  expect(row?.emailVerified).toBe(false);
});
