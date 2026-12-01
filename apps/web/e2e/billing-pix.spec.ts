import { expect, type Page, test } from "@playwright/test";
import { member, tenantProfile, user } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { gotoHydrated, signUp, testCpf } from "./helpers";

const database = e2eDatabase();

/** Subscribing asks for the holder's name and CPF; a fresh account gets fictitious ones. */
async function giveBillingHolder(email: string, fullName: string): Promise<void> {
  const [row] = await database
    .select({ tenantId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(eq(user.email, email));
  if (row === undefined) {
    throw new Error(`Conta de teste sem perfil: ${email}`);
  }
  const holder = { fullName, cpf: testCpf().replace(/\D/g, "") };
  await database
    .insert(tenantProfile)
    .values({ tenantId: row.tenantId, ...holder })
    .onConflictDoUpdate({ target: tenantProfile.tenantId, set: holder });
}

/** The fake Asaas puts the charge in the Pix code, so the test can pay that very charge. */
async function chargeIdShownIn(page: Page): Promise<string> {
  const code = await page
    .getByRole("dialog", { name: "Pagar com Pix" })
    .locator("p.font-mono")
    .textContent();
  const chargeId = /\/pix\/(pay_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/.exec(code ?? "")?.[1];
  if (chargeId === undefined) {
    throw new Error(`Código Pix sem cobrança: ${code ?? ""}`);
  }
  return chargeId;
}

test("the reseller subscribes by Pix inside SellBridge and sees the plan active once paid", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = await signUp(page, "Loja Pix Plano E2E");
  await giveBillingHolder(email, "Loja Pix Plano E2E");

  await gotoHydrated(page, "/assinatura");
  await page.getByRole("button", { name: "Assinar o Start" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Pix/ }).click();

  const dialog = page.getByRole("dialog", { name: "Pagar com Pix" });
  await expect(dialog.getByRole("img", { name: /QR code do Pix de R\$\s97,00/ })).toBeVisible();
  await expect(dialog.getByText("SellBridge Start · mensalidade")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Copiar código Pix" })).toBeVisible();
  await expect(page).toHaveURL(/\/assinatura/);

  await page.request.get(`/__e2e/asaas/test/receber/${await chargeIdShownIn(page)}`);

  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Pix recebido. Seu plano já está ativo.")).toBeVisible();
  await expect(page.getByText("Você está no Start")).toBeVisible();
});
