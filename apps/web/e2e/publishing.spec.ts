import { expect, test, type Page } from "@playwright/test";
import { Queue } from "bullmq";
import {
  QUEUE_NAMES,
  STOCK_SYNC_JOB_NAME,
  STOCK_SYNC_JOB_OPTIONS,
} from "@sellbridge/shared/queues";
import { DESCRIPTION_AUTOMATIC_ATTEMPTS } from "@sellbridge/database/repositories";
import { formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { resellerPriceCents, STANDARD_ASAAS_FEE_RATES } from "@sellbridge/shared/payer-fee";
import { listings, listingTargets, supplierProducts, suppliers } from "@sellbridge/database/schema";
import { and, eq, gt, like } from "drizzle-orm";
import { requireEnvironmentVariable } from "./environment";
import {
  completeOnboarding,
  gotoHydrated,
  setListFilters,
  signUp,
  waitForHydration,
  waitForListingAi,
  continueToPrice,
  continueToText,
  publishAndSeeListings,
  chooseConnectedStoreSupplier,
} from "./helpers";
import { e2eDatabase } from "./database";

/** Worker round trip (queue + mocked marketplace latency) before a status settles. */
const STATUS_TIMEOUT = 20_000;

/** The publish screen's warning for a price that loses money, with the lowest one that pays. */
const LOSS_WARNING = /Com esse preço você perde dinheiro\. Cobre pelo menos R\$\s[\d.,]+/;

/** The status line of a listing card ("No ar na Loja X", "Não publicado na Loja X"...). */
function cardStatus(page: Page, status: string) {
  return page.getByText(status, { exact: true }).filter({ visible: true });
}

async function onboardWithBhBeauty(page: Page) {
  await expect(page).toHaveURL(/\/onboarding/);
  await completeOnboarding(page);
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
  await chooseConnectedStoreSupplier(page, "BH Beauty Distribuidora");
  await expect(page.getByText(shopName, { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(
    page.getByText("Conectada", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
}

/** What the reseller pays for the product on the publish form, plus a cent, as the field shows it. */
async function centAboveCost(page: Page): Promise<string> {
  const productId = new URL(page.url()).searchParams.get("productId") ?? "";
  const database = e2eDatabase();
  try {
    const [row] = await database
      .select({ costCents: supplierProducts.costCents })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, productId));
    if (!row) throw new Error(`Product on the publish form not found: ${page.url()}`);
    return formatCentsForInput(resellerPriceCents(row.costCents, STANDARD_ASAAS_FEE_RATES) + 1);
  } finally {
    await database.$client.end();
  }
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
  await expect(page.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
  await waitForListingAi(page);
}

/** Decision of 04/12/2026: the price opens on the one that leaves 30%. */
async function expectRecommendedPrice(page: Page) {
  await expect(page.getByText(/^Este é o preço recomendado\./)).toBeVisible();
}

/** From the photos to the last step, with a title of the test's own. */
async function writeTitleAndContinue(page: Page, title: string) {
  await continueToText(page);
  await page.getByLabel("Título").fill(title);
  await continueToPrice(page);
}

test("conecta loja simulada, publica produto e acompanha o status", async ({ page }) => {
  await signUp(page, "Revendedora Publicação");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja E2E");

  await openPublishFormForFirstProduct(page);
  await writeTitleAndContinue(page, "Produto publicado pelo teste E2E");
  await expectRecommendedPrice(page);
  await expect(page.getByText(/^Você ganha (cerca de )?R\$\s[\d.,]+ em cada venda$/)).toBeVisible();
  await page.getByRole("button", { name: "Publicar" }).click();
  // A screen reader lands on what happened, not on the button that left the screen.
  await expect(page.getByRole("heading", { name: "Pronto!" })).toBeFocused();
  await page.getByRole("link", { name: "Ver minhas publicações" }).click();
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
  await continueToText(page);
  await page.getByLabel("Título").fill(title);
  await page.getByRole("textbox", { name: "Descrição" }).fill("QA [descricao recusada]");
  await continueToPrice(page);
  await publishAndSeeListings(page);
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
  await continueToText(page);
  await continueToPrice(page);
  await publishAndSeeListings(page);

  // Same product again: the store that already has it is shown and cannot be chosen.
  await openPublishFormForFirstProduct(page);
  await continueToText(page);
  await continueToPrice(page);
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
  await writeTitleAndContinue(page, "Produto com ações");
  const justAboveCost = await centAboveCost(page);
  await publishAndSeeListings(page);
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
  await writeTitleAndContinue(page, "Produto recusado [falha] no marketplace");
  await publishAndSeeListings(page);
  // The photo's state button says the problem; its menu says where, and why.
  const state = page.getByRole("button", { name: /^Ações de .*: Não publicado$/ });
  await expect(state).toBeVisible({ timeout: STATUS_TIMEOUT });
  // One button on the card, the fix; the reason and the retry are one tap away, on the photo's
  // state button.
  await expect(
    page.getByRole("button", { name: "Corrigir título" }).filter({ visible: true }),
  ).toBeVisible();
  await state.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByText("Não publicado na Loja Recusa", { exact: true })).toBeVisible();
  await expect(
    menu.getByText("Anúncio recusado: o título contém termos não permitidos", { exact: false }),
  ).toBeVisible();

  await menu.getByRole("menuitem", { name: "Tentar de novo" }).click();
  await expect(
    page.getByText("Publicando de novo. Acompanhe em Publicações.").filter({ visible: true }),
  ).toBeVisible();
  await expect(state).toBeVisible({ timeout: STATUS_TIMEOUT });
});

test("valida o formulário de publicação e bloqueia preço abaixo do custo", async ({ page }) => {
  await signUp(page, "Revendedor Validação");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Validação");

  await openPublishFormForFirstProduct(page);
  await continueToText(page);
  await page.getByLabel("Título").fill("curto");
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(
    page.getByText("O título deve ter ao menos 10 caracteres").filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Confira o texto" })).toBeVisible();

  await page.getByLabel("Título").fill("Título válido para o anúncio");
  await continueToPrice(page);
  const aboveCost = await centAboveCost(page);
  await page.getByLabel("Por quanto você quer vender?").fill("0,01");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(page.getByText(LOSS_WARNING).filter({ visible: true })).toBeVisible();

  // One cent above the cost: no longer below it, but the fees turn it into a loss.
  await page.getByLabel("Por quanto você quer vender?").fill(aboveCost);
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(page.getByText(LOSS_WARNING).filter({ visible: true })).toBeVisible();
});

// Partners' report of 23/11/2026: a price at a loss left "Publicar" looking fine until clicked.
test("diz o preço mínimo ao lado do preço enquanto ele dá prejuízo, antes de publicar", async ({
  page,
}) => {
  await signUp(page, "Revendedor Prejuízo ao Lado");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Prejuízo");
  await openPublishFormForFirstProduct(page);
  await continueToText(page);
  await continueToPrice(page);

  await page.getByLabel("Por quanto você quer vender?").fill(await centAboveCost(page));

  const note = page.locator("#price-problem");
  await expect(note).toHaveText(LOSS_WARNING);
  await expect(page.getByLabel("Por quanto você quer vender?")).toHaveAttribute(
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
  await waitForListingAi(page);
  await writeTitleAndContinue(page, "Produto esgotado no fornecedor");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(
    page.getByText(/Este produto está sem estoque/).filter({ visible: true }),
  ).toBeVisible();
  // The refusal was about the listing as it was: a change takes it away.
  await page.getByLabel("Por quanto você quer vender?").fill("999,90");
  await expect(page.getByText(/Este produto está sem estoque/)).toHaveCount(0);
});

test("publicar sem lojas conectadas leva à conexão de loja", async ({ page }) => {
  await signUp(page, "Revendedor Sem Loja");
  await onboardWithBhBeauty(page);
  // No store sells BH Beauty yet: the supplier page offers no "Publicar" and says why.
  await gotoHydrated(page, "/fornecedores");
  await page.getByRole("link", { name: "BH Beauty Distribuidora" }).click();
  await expect(
    page.getByText("Para publicar, adicione este fornecedor a uma das suas lojas."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Publicar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Publicar", exact: true })).toHaveCount(0);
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

async function startQueueOfTwo(page: Page) {
  // The store sells BH Beauty only: two of its products, queued as the full publish screen does.
  await gotoHydrated(page, "/catalogo?query=BH%20Beauty");
  await expect(page.getByRole("heading", { name: "Catálogo" })).toBeVisible();
  const links = page.locator('a[href*="/publicacoes/nova?productId="]');
  const productIds = await Promise.all(
    [0, 1].map(async (index) => {
      const href = await links.nth(index).getAttribute("href");
      return new URL(href ?? "", "http://localhost").searchParams.get("productId") ?? "";
    }),
  );
  const queue = new URLSearchParams({
    productId: productIds[0] ?? "",
    fila: JSON.stringify(productIds),
  });
  await gotoHydrated(page, `/publicacoes/nova?${queue.toString()}`);

  await expect(page).toHaveURL(/\/publicacoes\/nova/);
  await expect(page.getByText("Produto 1 de 2", { exact: true })).toBeVisible();
  await waitForListingAi(page);
}

test("publica vários produtos do catálogo em fila, um de cada vez", async ({ page }) => {
  await signUp(page, "Revendedora Lote");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Lote");
  await startQueueOfTwo(page);

  await continueToText(page);
  await continueToPrice(page);
  await expectRecommendedPrice(page);
  await page.getByRole("button", { name: "Publicar e seguir" }).click();

  await expect(page.getByText("Produto 2 de 2", { exact: true })).toBeVisible();
  // The next product starts over, on its photos.
  await expect(page.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
  await waitForListingAi(page);
  await continueToText(page);
  await continueToPrice(page);
  // The store chosen on the first product carries over to the next one.
  await expect(page.getByRole("checkbox", { name: /Loja Lote/ })).toBeChecked();
  await expectRecommendedPrice(page);
  await publishAndSeeListings(page);
  await expect(cardStatus(page, "No ar na Loja Lote")).toHaveCount(2, {
    timeout: STATUS_TIMEOUT,
  });

  await gotoHydrated(page, "/catalogo?query=BH%20Beauty");
  await expect(page.getByText("Publicado", { exact: true }).filter({ visible: true })).toHaveCount(
    2,
  );
});

test("pula um produto da fila e publica o outro com preço próprio", async ({ page }) => {
  await signUp(page, "Revendedora Margem");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Margem");
  await startQueueOfTwo(page);

  await page.getByRole("button", { name: "Pular este" }).click();
  await expect(page.getByText("Produto 2 de 2", { exact: true })).toBeVisible();
  await waitForListingAi(page);

  await continueToText(page);
  await continueToPrice(page);
  // Typing a price of her own offers the way back to the recommended one.
  const price = page.getByLabel("Por quanto você quer vender?");
  const marginPrice = parseBrlToCents(await price.inputValue());
  if (marginPrice === null) throw new Error("The opening price is not a price");
  await price.fill(formatCentsForInput(marginPrice + 1_000));
  await expect(page.getByRole("button", { name: /o recomendado$/ })).toBeVisible();
  await publishAndSeeListings(page);
  await expect(cardStatus(page, "No ar na Loja Margem")).toHaveCount(1, {
    timeout: STATUS_TIMEOUT,
  });
});

test("volta um passo sem perder o que foi escrito, e o clique duplo não pula passo", async ({
  page,
}) => {
  await signUp(page, "Revendedora Passos");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Passos");
  await openPublishFormForFirstProduct(page);

  await page.getByRole("button", { name: "Continuar", exact: true }).dblclick();
  await expect(page.getByRole("heading", { name: "Confira o texto" })).toBeVisible();
  await page.getByLabel("Título").fill("Título escrito pela revendedora");
  await continueToPrice(page);

  // The phone's own back button does the same as "Voltar".
  await page.goBack();
  await expect(page.getByLabel("Título")).toHaveValue("Título escrito pela revendedora");
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
});

test("recarregar no último passo volta às fotos, para ela rever o texto", async ({ page }) => {
  await signUp(page, "Revendedora Recarrega");
  await onboardWithBhBeauty(page);
  await connectMockStore(page, "Loja Recarrega");
  await openPublishFormForFirstProduct(page);
  await writeTitleAndContinue(page, "Título que a página perde");

  await page.reload();

  await expect(page.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
  await expect(page).toHaveURL(/passo=fotos/);
});
