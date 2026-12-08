import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { gotoHydrated, signUp } from "./helpers";

const AVATAR_FIXTURE = fileURLToPath(new URL("./fixtures/avatar.png", import.meta.url));

test("adiciona, mostra e remove a foto de perfil", async ({ page }) => {
  await signUp(page, "Revendedor Com Foto");
  // Sign-up ends on the region step; let that navigation finish before leaving.
  await expect(page).toHaveURL(/\/onboarding/);
  await gotoHydrated(page, "/perfil");
  await expect(page).toHaveTitle("Meu perfil | SellBridge");
  // The page now opens on the person: their name is the heading.
  await expect(page.getByRole("heading", { level: 1, name: "Revendedor Com Foto" })).toBeVisible();

  await page.getByLabel("Escolher foto de perfil").setInputFiles(AVATAR_FIXTURE);
  await expect(page.getByText("Foto de perfil atualizada")).toBeVisible();

  // The desktop rail shows the photo in the account button.
  const account = page
    .getByRole("complementary", { name: "Menu lateral" })
    .getByRole("button", { name: /Menu do usuário/ });
  const accountPhoto = account.locator("img[src^='/api/perfil/foto/']");
  await expect(accountPhoto).toBeVisible();
  const source = await accountPhoto.getAttribute("src");
  const photo = await page.request.get(source ?? "");
  expect(photo.status()).toBe(200);
  expect(photo.headers()["content-type"]).toBe("image/webp");

  await page.getByRole("button", { name: "Remover" }).click();
  await expect(page.getByText("Foto de perfil removida")).toBeVisible();
  await expect(accountPhoto).toHaveCount(0);
  expect((await page.request.get(source ?? "")).status()).toBe(404);
});

test("recusa arquivo que não é imagem e esconde fotos de quem não está logado", async ({
  page,
  playwright,
  baseURL,
}) => {
  await signUp(page, "Revendedor Foto Falsa");
  const fakeImage = await page.request.post("/api/perfil/foto", {
    multipart: {
      file: {
        name: "foto.png",
        mimeType: "image/png",
        buffer: Buffer.from("%PDF-1.7 not an image"),
      },
    },
  });
  expect(fakeImage.status()).toBe(400);
  expect(await fakeImage.json()).toEqual({ error: "Envie uma imagem PNG, JPG ou WEBP" });

  if (baseURL === undefined) {
    throw new Error("baseURL ausente na configuração do Playwright");
  }
  const anonymous = await playwright.request.newContext({ baseURL });
  const response = await anonymous.get(
    "/api/perfil/foto/someone/00000000-0000-0000-0000-000000000000.webp",
  );
  expect(response.status()).toBe(401);
  await anonymous.dispose();
});

test("o cartão da conta abre o menu da conta", async ({ page }) => {
  await signUp(page, "Revendedor Menu Avatar");
  await expect(page).toHaveURL(/\/onboarding/);
  await gotoHydrated(page, "/onboarding");
  await page.getByRole("button", { name: /Menu do usuário: Revendedor Menu Avatar/ }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Meu perfil" }).click();
  await expect(page).toHaveURL(/\/perfil/);
});

test("guarda as escolhas de aviso entre visitas, com o e-mail desligado até a pessoa ligar", async ({
  page,
}) => {
  await signUp(page, "Revendedor Avisos");
  await expect(page).toHaveURL(/\/onboarding/);
  await gotoHydrated(page, "/configuracoes?secao=notificacoes");
  // Notice e-mail is opt-in: every switch is offered and starts off.
  const storeEmail = page.getByRole("switch", { name: "E-mail: Loja desconectada" });
  await expect(storeEmail).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "E-mail: Venda paga" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "No app: Pedido entregue" })).toBeChecked();
  const storeInApp = page.getByRole("switch", { name: "No app: Loja desconectada" });
  await expect(storeInApp).toBeChecked();

  await storeInApp.click();
  await expect(storeInApp).not.toBeChecked();
  await storeEmail.click();
  await expect(storeEmail).toBeChecked();
  await page.waitForLoadState("networkidle");
  await gotoHydrated(page, "/configuracoes?secao=notificacoes");
  await expect(page.getByRole("switch", { name: "No app: Loja desconectada" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "E-mail: Loja desconectada" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "E-mail: Venda paga" })).not.toBeChecked();
});
