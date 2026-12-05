import { expect, test, type Page } from "@playwright/test";
import { Queue } from "bullmq";
import {
  QUEUE_NAMES,
  STOCK_SYNC_JOB_NAME,
  STOCK_SYNC_JOB_OPTIONS,
} from "@sellbridge/shared/queues";
import { DESCRIPTION_AUTOMATIC_ATTEMPTS } from "@sellbridge/database/repositories";
import { listings, listingTargets, supplierProducts, suppliers } from "@sellbridge/database/schema";
import { and, eq, gt, like } from "drizzle-orm";
import { requireEnvironmentVariable } from "./environment";
import {
  completeOnboarding,
  gotoHydrated,
  setListFilters,
  signUp,
  waitForHydration,
} from "./helpers";
import { e2eDatabase } from "./database";

/** Worker round trip (queue + mocked marketplace latency) before a status settles. */
const STATUS_TIMEOUT = 20_000;

/** The status line of a listing card ("No ar na Loja X", "Não publicado na Loja X"...). */
function cardStatus(page: Page, status: string) {
  return page.getByText(status, { exact: true }).filter({ visible: true });
}

async function onboardWithBhBeauty(page: Page) {
  await expect(page).toHaveURL(/\/onboarding/);
  await completeOnboarding(page, "BH Beauty Distribuidora");
  // Next setup step: connect a store.
  await expect(page).toHaveURL(/\/lojas/);
}

async function connectMockStore(page: Page, shopName: string) {
  await gotoHydrated(page, "/lojas");
  await expect(page.getByRole("heading", { name: "Conecte sua primeira loja" })).toBeVisible();
  await page.getByRole("link", { name: "Conectar Mercado Livre" }).click();

  // The consent page arrives through a server redirect, i.e. a full page load.
  await expect(page.getByRole("heading", { name: "Autorizar o SellBridge" })).toBeVisible();
  await waitForHydration(page);
  await page.getByLabel("Nome da loja").fill(shopName);
  await page.getByRole("button", { name: "Autorizar acesso" }).click();

  await expect(page).toHaveURL(/\/lojas/);
  // The toast only shows once /lojas hydrates, which a busy dev server can take a while to do.
  await expect(
    page.getByText(`Loja "${shopName}" conectada`).filter({ visible: true }),
  ).toBeVisible({ timeout: STATUS_TIMEOUT });
  await expect(page.getByText(shopName, { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(
    page.getByText("Conectada", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
}

/** The unit cost shown on the publish form, plus one cent, in the field's format. */
async function centAboveCost(page: Page): Promise<string> {
  const hint = await page.locator("#price-hint").innerText();
  const match = /R\$\s*([\d.]+),(\d{2})/.exec(hint);
  if (!match) throw new Error(`Unit cost not found in: ${hint}`);
  const cents = Number(`${match[1]?.replaceAll(".", "")}${match[2]}`) + 1;
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}

async function openPublishFormForFirstProduct(page: Page) {
  await gotoHydrated(page, "/fornecedores");
  await page.getByRole("link", { name: "BH Beauty Distribuidora" }).click();
  await expect(
    page.getByRole("heading", { name: "BH Beauty Distribuidora", exact: true }),
  ).toBeVisible();
  await waitForHydration(page);
  await setListFilters(page, { toggle: ["Só com estoque"] });
  await expect(page).toHaveURL(/inStock=true/);
  await page.getByRole("link", { name: "Publicar" }).first().click();
  await expect(page.getByRole("heading", { name: "Nova publicação" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The supplier's suggested price may not pay Mercado Livre's shipping: take one that profits.
  await page.getByRole("button", { name: /^Margem 25%/ }).click();
}

test("conecta loja simulada, publica produto e acompanha o status", async ({ page }) => {
  await signUp(page, "Revendedora Publicação");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja E2E");

  await openPublishFormForFirstProduct(page);
  await expect(page.getByText("Lucro estimado").filter({ visible: true })).toBeVisible();
  await page.getByLabel("Título").fill("Produto publicado pelo teste E2E");
  await page.getByRole("button", { name: "Publicar" }).click();

  await expect(page).toHaveURL(/\/publicacoes/);
  await expect(
    page.getByText("Produto publicado pelo teste E2E").filter({ visible: true }),
  ).toBeVisible();
  await expect(cardStatus(page, "No ar na Loja E2E")).toBeVisible({ timeout: STATUS_TIMEOUT });
  await expect(page.getByText(/^margem \d+%$/).filter({ visible: true })).toBeVisible();
  // The marketplace ad is one click away, in the card's menu.
  await page.getByRole("button", { name: "Ações de Produto publicado pelo teste E2E" }).click();
  await expect(page.getByRole("menuitem", { name: /^Loja E2E/ })).toHaveAttribute(
    "href",
    /\/__e2e\/listing\//,
  );
});

test("avisa a descrição que não chegou ao marketplace e reenvia", async ({ page }) => {
  test.setTimeout(120_000);
  const title = `QA description ${Date.now()} [sem descricao]`;
  await signUp(page, "Description Retry Customer");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Descrição");

  // The mock marketplace takes the listing but refuses the description of this title.
  await openPublishFormForFirstProduct(page);
  await page.getByLabel("Título").fill(title);
  // The AI card beside the form is a region also named "Descrição"; fill the field itself.
  await page
    .getByRole("textbox", { name: "Descrição", exact: true })
    .fill("QA [descricao recusada]");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(cardStatus(page, "No ar na Loja Descrição")).toBeVisible({
    timeout: STATUS_TIMEOUT,
  });
  // Keep automatic resends refused, then wait for their permanent failure before repairing
  // the fixture. A fresh page reads the warning even if its previous query stopped polling.
  await exhaustDescriptionRetries(title);
  await gotoHydrated(page, "/publicacoes");
  const card = page.getByRole("article", { name: title });
  await expect(card.getByText("Descrição não enviada")).toBeVisible({ timeout: STATUS_TIMEOUT });
  await repairDescription(title);

  await card.getByRole("button", { name: "Reenviar descrição" }).click();
  await expect(page.getByText(/^Descrição reenviada/).filter({ visible: true })).toBeVisible();
  await expect(card.getByText("Descrição não enviada")).toBeHidden({ timeout: STATUS_TIMEOUT });
});

test("não deixa publicar o mesmo produto duas vezes na mesma loja", async ({ page }) => {
  await signUp(page, "Revendedora Duplicado");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Única");

  await openPublishFormForFirstProduct(page);
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(page).toHaveURL(/\/publicacoes/);

  // Same product again: the store that already has it is shown and cannot be chosen.
  await openPublishFormForFirstProduct(page);
  const store = page.getByRole("checkbox", { name: /Loja Única/ });
  await expect(store).toBeDisabled();
  await expect(store).not.toBeChecked();
  await expect(page.getByText("Já publicado aqui").filter({ visible: true })).toBeVisible();
});

test("edita preço, pausa e reativa uma publicação", async ({ page }) => {
  await signUp(page, "Revendedora Ações");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Ações");
  await openPublishFormForFirstProduct(page);
  const justAboveCost = await centAboveCost(page);
  await page.getByLabel("Título").fill("Produto com ações");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(cardStatus(page, "No ar na Loja Ações")).toBeVisible({ timeout: STATUS_TIMEOUT });

  await page.getByRole("button", { name: "Ações de Produto com ações" }).click();
  await page.getByRole("menuitem", { name: "Editar preço" }).click();
  const price = page.getByLabel("Preço de venda (R$)");
  await price.fill("0,50");
  await expect(
    page.getByText(/O preço precisa ser maior que o custo/).filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Salvar preço" })).toBeDisabled();
  // Above the cost but under the break-even: the dialog names the lowest price that pays.
  await price.fill(justAboveCost);
  await expect(
    page
      .getByText(/Abaixo de R\$\s[\d.,]+ você tem prejuízo depois das taxas/)
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Salvar preço" })).toBeDisabled();
  await price.fill("999,90");
  await page.getByRole("button", { name: "Salvar preço" }).click();
  await expect(page.getByText(/^Preço atualizado/).filter({ visible: true })).toBeVisible();
  await expect(page.getByText("R$ 999,90").filter({ visible: true })).toBeVisible();

  await page.getByRole("button", { name: "Ações de Produto com ações" }).click();
  await page.getByRole("menuitem", { name: "Pausar" }).click();
  await expect(page.getByText("Pausado em 1 loja").filter({ visible: true })).toBeVisible();
  await expect(cardStatus(page, "Pausado na Loja Ações")).toBeVisible();
  // Pausing keeps the menu open so the new state shows in place; close it to reach the card.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Ações de Produto com ações" })).toBeHidden();

  await page.getByRole("checkbox", { name: "Selecionar Produto com ações" }).click();
  await page
    .getByRole("region", { name: "Ações em lote" })
    .getByRole("button", { name: "Reativar" })
    .click();
  await expect(page.getByText("Reativado em 1 loja").filter({ visible: true })).toBeVisible();
  await expect(cardStatus(page, "No ar na Loja Ações")).toBeVisible();
  await expect(page.getByRole("region", { name: "Ações em lote" })).toHaveCount(0);
});

test("mostra erro com motivo e permite reprocessar", async ({ page }) => {
  await signUp(page, "Revendedor Erro");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Recusa");

  await openPublishFormForFirstProduct(page);
  await page.getByLabel("Título").fill("Produto recusado [falha] no marketplace");
  await page.getByRole("button", { name: "Publicar" }).click();

  await expect(page).toHaveURL(/\/publicacoes/);
  await expect(cardStatus(page, "Não publicado na Loja Recusa")).toBeVisible({
    timeout: STATUS_TIMEOUT,
  });
  // The reason is written on the card, with no hover or tap to find it.
  await expect(
    page
      .getByText("Anúncio recusado: o título contém termos não permitidos", { exact: false })
      .filter({ visible: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(
    page.getByText("Publicando de novo. Acompanhe em Publicações.").filter({ visible: true }),
  ).toBeVisible();
  await expect(cardStatus(page, "Não publicado na Loja Recusa")).toBeVisible({
    timeout: STATUS_TIMEOUT,
  });
});

test("valida o formulário de publicação e bloqueia preço abaixo do custo", async ({ page }) => {
  await signUp(page, "Revendedor Validação");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Validação");

  await openPublishFormForFirstProduct(page);
  await page.getByLabel("Título").fill("curto");
  await page.getByLabel("Preço de venda", { exact: true }).fill("0,01");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(
    page.getByText("O título deve ter ao menos 10 caracteres").filter({ visible: true }),
  ).toBeVisible();

  await page.getByLabel("Título").fill("Título válido para o anúncio");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(
    page
      .getByText("O preço de venda precisa ser maior que o custo do fornecedor")
      .filter({ visible: true }),
  ).toBeVisible();

  // One cent above the cost: no longer below it, but the fees turn it into a loss.
  await page.getByLabel("Preço de venda", { exact: true }).fill(await centAboveCost(page));
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(
    page
      .getByText(
        /Com as taxas do Mercado Livre, o preço mínimo para não ter prejuízo é R\$\s[\d.,]+/,
      )
      .filter({ visible: true }),
  ).toBeVisible();
});

// Partners' report of 23/11/2026: a price at a loss left "Publicar" looking fine until clicked.
test("diz o preço mínimo ao lado do preço enquanto ele dá prejuízo, antes de publicar", async ({
  page,
}) => {
  await signUp(page, "Revendedor Prejuízo ao Lado");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Prejuízo");
  await openPublishFormForFirstProduct(page);

  await page.getByLabel("Preço de venda", { exact: true }).fill(await centAboveCost(page));

  const note = page.locator("#price-error");
  await expect(note).toHaveText(
    /Com as taxas do Mercado Livre, o preço mínimo para não ter prejuízo é R\$\s[\d.,]+/,
  );
  await expect(page.getByLabel("Preço de venda", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

/** The listing's description failed and no automatic resend is left: only "Reenviar" sends it. */
async function requestDescriptionSync(): Promise<void> {
  const url = new URL(requireEnvironmentVariable("REDIS_URL"));
  url.pathname = `/${process.env.E2E_REDIS_DB ?? "1"}`;
  const queue = new Queue(QUEUE_NAMES.stockPriceSync, { connection: { url: url.toString() } });
  try {
    await queue.add(STOCK_SYNC_JOB_NAME, {}, STOCK_SYNC_JOB_OPTIONS);
  } finally {
    await queue.close();
  }
}

async function exhaustDescriptionRetries(title: string): Promise<void> {
  const database = e2eDatabase();
  try {
    await requestDescriptionSync();
    await expect
      .poll(
        async () => {
          const targets = await database
            .select({ attempts: listingTargets.descriptionAttempts })
            .from(listingTargets)
            .innerJoin(listings, eq(listings.id, listingTargets.listingId))
            .where(eq(listings.title, title));
          return targets.map((target) => target.attempts);
        },
        { timeout: 60_000 },
      )
      .toEqual([DESCRIPTION_AUTOMATIC_ATTEMPTS]);
  } finally {
    await database.$client.end();
  }
}

async function repairDescription(title: string): Promise<void> {
  const database = e2eDatabase();
  try {
    await database
      .update(listings)
      .set({ description: "A valid QA product description." })
      .where(eq(listings.title, title));
  } finally {
    await database.$client.end();
  }
}

/** A BH Beauty product with stock: what the publish form opens for. */
async function inStockProductId(): Promise<string> {
  const database = e2eDatabase();
  try {
    const [row] = await database
      .select({ id: supplierProducts.id })
      .from(supplierProducts)
      .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
      .where(
        and(
          like(suppliers.name, "BH Beauty%"),
          eq(supplierProducts.active, true),
          gt(supplierProducts.stock, 0),
        ),
      )
      .limit(1);
    if (!row) throw new Error("Seed sem produto da BH Beauty com estoque");
    return row.id;
  } finally {
    await database.$client.end();
  }
}

/** A BH Beauty product the supplier has none of: the server must refuse to publish it. */
async function outOfStockProductId(): Promise<string> {
  const database = e2eDatabase();
  try {
    const [row] = await database
      .select({ id: supplierProducts.id })
      .from(supplierProducts)
      .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
      .where(
        and(
          like(suppliers.name, "BH Beauty%"),
          eq(supplierProducts.active, true),
          eq(supplierProducts.stock, 0),
        ),
      )
      .limit(1);
    if (!row) throw new Error("Seed sem produto esgotado da BH Beauty");
    return row.id;
  } finally {
    await database.$client.end();
  }
}

test("recusa no servidor publicar um produto sem estoque", async ({ page }) => {
  await signUp(page, "Revendedora Sem Estoque");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Sem Estoque");
  await gotoHydrated(page, `/publicacoes/nova?productId=${await outOfStockProductId()}`);
  await page.getByLabel("Título").fill("Produto esgotado no fornecedor");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(
    page.getByText(/Este produto está sem estoque/).filter({ visible: true }),
  ).toBeVisible();
});

test("publicar sem lojas conectadas leva à conexão de loja", async ({ page }) => {
  await signUp(page, "Revendedor Sem Loja");
  await onboardWithBhBeauty(page);
  // No store sells BH Beauty yet: the supplier page disables "Publicar" and says why.
  await gotoHydrated(page, "/fornecedores");
  await page.getByRole("link", { name: "BH Beauty Distribuidora" }).click();
  await expect(
    page.getByText("Para publicar, adicione este fornecedor a uma das suas lojas."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Publicar" }).first()).toBeDisabled();
  // An old link to the publish form still points to connecting a store.
  await gotoHydrated(page, `/publicacoes/nova?productId=${await inStockProductId()}`);
  await expect(
    page.getByText("Conecte uma loja antes de publicar").filter({ visible: true }),
  ).toBeVisible();
  // The setup strip above also links to stores; this is the form's own link.
  await page.getByRole("link", { name: "Conectar loja" }).last().click();
  await expect(page).toHaveURL(/\/lojas/);
});

test("desconecta uma loja após confirmação", async ({ page }) => {
  await signUp(page, "Revendedor Desconecta");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Temporária");
  await page.getByRole("button", { name: "Opções de Loja Temporária" }).click();
  await page.getByRole("menuitem", { name: "Desconectar" }).click();
  await expect(page.getByRole("dialog")).toContainText("Desconectar Loja Temporária?");
  await page.getByRole("dialog").getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByText("Loja desconectada").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conecte sua primeira loja" })).toBeVisible();
});

test("publica vários produtos do catálogo de uma vez com regra de preço", async ({ page }) => {
  await signUp(page, "Revendedora Lote");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Lote");

  // The store sells BH Beauty only: pick two of its products.
  await gotoHydrated(page, "/catalogo?query=BH%20Beauty");
  await expect(page.getByRole("heading", { name: "Catálogo" })).toBeVisible();
  const boxes = page.getByRole("checkbox", { name: /^Selecionar / });
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  await page.getByRole("button", { name: "Publicar selecionados" }).click();

  const dialog = page.getByRole("dialog", { name: "Publicar 2 produtos" });
  await expect(dialog.getByText("Loja Lote").filter({ visible: true })).toBeVisible();
  await dialog.getByLabel("Margem de lucro").fill("2");
  await expect(
    dialog.getByText("Use uma margem entre 5% e 80%").filter({ visible: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Publicar em 1 loja" })).toBeDisabled();
  // The margin asked is what is left after the fees, like "Margem 40%" of one listing: the
  // receipt shows a 40% profit (or a hair more, from the price ending in ,90).
  await dialog.getByLabel("Margem de lucro").fill("40");
  await expect(dialog.getByText(/\(4\d%\)$/).filter({ visible: true })).toBeVisible();
  await expect(dialog.getByText(/,90$/).filter({ visible: true }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Publicar em 1 loja" }).click();

  // The dialog follows the batch to its end instead of leaving the reseller guessing.
  await expect(dialog.getByRole("progressbar", { name: "Andamento da publicação" })).toBeVisible();
  await expect(dialog.getByText("2 de 2 · 100%")).toBeVisible({ timeout: STATUS_TIMEOUT });
  await expect(dialog.getByText("concluído")).toBeVisible();
  await expect(dialog.getByText("Tudo no ar")).toBeVisible();
  await expect(dialog.getByText("2 anúncios no ar")).toBeVisible();
  await dialog.getByRole("button", { name: "Ver publicações" }).click();

  await expect(page).toHaveURL(/\/publicacoes/);
  await expect(cardStatus(page, "No ar na Loja Lote")).toHaveCount(2, {
    timeout: STATUS_TIMEOUT,
  });

  await gotoHydrated(page, "/catalogo?query=BH%20Beauty");
  await expect(page.getByText("Publicado", { exact: true }).filter({ visible: true })).toHaveCount(
    2,
  );
});

test("publica em lote com margem própria para um dos produtos", async ({ page }) => {
  await signUp(page, "Revendedora Margem");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Margem");

  // The store sells BH Beauty only: pick two of its products.
  await gotoHydrated(page, "/catalogo?query=BH%20Beauty");
  const boxes = page.getByRole("checkbox", { name: /^Selecionar / });
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  await page.getByRole("button", { name: "Publicar selecionados" }).click();

  const dialog = page.getByRole("dialog", { name: "Publicar 2 produtos" });
  const salePrice = dialog
    .locator("dt", { hasText: "Preço de venda" })
    .locator("xpath=following-sibling::dd[1]");
  const sharedPrice = await salePrice.textContent();

  await dialog.getByRole("button", { name: "Usar outra margem neste produto" }).click();
  await dialog.getByLabel("Margem deste produto").fill("50");
  await expect(salePrice).not.toHaveText(sharedPrice ?? "");
  const adjustedPrice = (await salePrice.textContent()) ?? "";
  await expect(dialog.getByText("Vale para 1 de 2", { exact: false })).toBeVisible();
  await expect(dialog.getByText("1 com margem própria", { exact: false })).toBeVisible();

  // The other product keeps the shared margin; coming back keeps the override.
  await dialog.getByRole("button", { name: "Próximo produto" }).click();
  await expect(
    dialog.getByRole("button", { name: "Usar outra margem neste produto" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Produto anterior" }).click();
  await expect(dialog.getByLabel("Margem deste produto")).toHaveValue("50");

  await dialog.getByLabel("Margem deste produto").fill("2");
  await expect(dialog.getByText("Use uma margem entre 5% e 80%")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Publicar em 1 loja" })).toBeDisabled();
  await dialog.getByLabel("Margem deste produto").fill("50");
  await dialog.getByRole("button", { name: "Publicar em 1 loja" }).click();

  await expect(dialog.getByText("2 anúncios no ar")).toBeVisible({ timeout: STATUS_TIMEOUT });
  await dialog.getByRole("button", { name: "Ver publicações" }).click();
  await expect(page).toHaveURL(/\/publicacoes/);
  await expect(cardStatus(page, "No ar na Loja Margem")).toHaveCount(2, {
    timeout: STATUS_TIMEOUT,
  });
  await expect(
    page.getByText(adjustedPrice, { exact: true }).filter({ visible: true }),
  ).toHaveCount(1);
});
