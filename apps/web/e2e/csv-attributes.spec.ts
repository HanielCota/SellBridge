import { expect, test, type Page } from "@playwright/test";
import { supplierProducts, suppliers } from "@sellbridge/database/schema";
import { and, eq } from "drizzle-orm";
import {
  ADMIN_USER,
  completeOnboarding,
  enableAdminMode,
  gotoHydrated,
  signIn,
  signUp,
  waitForHydration,
  waitForListingAi,
  continueToPrice,
  continueToText,
  publishAndSeeListings,
  chooseConnectedStoreSupplier,
} from "./helpers";
import { e2eDatabase } from "./database";

/*
 * Item 18: a product imported by CSV with brand, model and barcode publishes without a missing
 * attribute error. "[exige atributos]" makes the simulated marketplace refuse the listing
 * without BRAND, MODEL and GTIN, as a Mercado Livre category that requires them does.
 */
const database = e2eDatabase();
const SUPPLIER = "BH Beauty Distribuidora";
const RUN = Date.now();
const SKU = `CSV-ATTR-${RUN}`;
const TITLE = `Kit escova [exige atributos] ${RUN}`;
/** Worker round trip (queue + mocked marketplace latency) before a status settles. */
const STATUS_TIMEOUT = 20_000;

let supplierId = "";

test.beforeAll(async () => {
  const [supplier] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(eq(suppliers.name, SUPPLIER));
  if (supplier === undefined) {
    throw new Error(`fornecedor ${SUPPLIER} não está no seed`);
  }
  supplierId = supplier.id;
});

test.afterAll(async () => {
  // Listings hold the product: the reseller's tenant is left, the product only deactivated.
  await database
    .update(supplierProducts)
    .set({ active: false })
    .where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.sku, SKU)));
  await database.$client.end();
});

async function importProductWithAttributes(page: Page) {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  await gotoHydrated(page, `/admin/fornecedores/${supplierId}?secao=produtos`);
  await page.getByRole("button", { name: "Importar planilha" }).click();
  // Complete (category, photo and, since 2026-11-10, NCM, origin and unit): a complete imported
  // product goes on sale at once, with no team review; an incomplete one would stay a draft.
  const csv = [
    "sku;titulo;descricao;custo;estoque;categoria;imagens;marca;modelo;gtin;peso_g;altura_cm;largura_cm;comprimento_cm;ncm;origem;unidade",
    `${SKU};${TITLE};Escova de cerdas macias para cabelos finos;19,90;8;beleza;https://imagens.sellbridge.test/escova.jpg;Escova Bela;EB-10;7891234567895;350;6;12;25;9603.29.00;0;UN`,
  ].join("\n");
  await page
    .getByLabel("Arquivo CSV (UTF-8) ou planilhas .xlsx")
    .setInputFiles({ name: "atributos.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Gerar prévia" }).click();
  await expect(
    page.getByText("1 produtos serão criados e 0 atualizados. 0 linhas com erro."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Confirmar importação" }).click();
  // Other specs may leave listings the import pauses: the sentence then goes on after the counts.
  await expect(page.getByText(/^Importação concluída: 1 criados e 0 atualizados/)).toBeVisible();
  const [product] = await database
    .select({ reviewStatus: supplierProducts.reviewStatus })
    .from(supplierProducts)
    .where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.sku, SKU)));
  expect(product?.reviewStatus).toBe("approved");
}

async function connectMockStore(page: Page, shopName: string) {
  await gotoHydrated(page, "/lojas");
  await page.getByRole("link", { name: "Conectar Mercado Livre" }).click();
  await expect(page.getByRole("heading", { name: "Autorizar o SellBridge" })).toBeVisible();
  await waitForHydration(page);
  await page.getByLabel("Nome da loja").fill(shopName);
  await page.getByRole("button", { name: "Autorizar acesso" }).click();
  await expect(
    page.getByText(`Loja "${shopName}" conectada`).filter({ visible: true }),
  ).toBeVisible({ timeout: STATUS_TIMEOUT });
  await chooseConnectedStoreSupplier(page, SUPPLIER);
}

test("produto importado por CSV com marca, modelo e GTIN vai ao ar sem erro de atributo", async ({
  page,
  browser,
}) => {
  // Two accounts, an import, onboarding, a store and a worker round trip.
  test.setTimeout(180_000);
  await importProductWithAttributes(page);

  const resellerContext = await browser.newContext({ locale: "pt-BR" });
  const reseller = await resellerContext.newPage();
  await signUp(reseller, "Revendedora Atributos");
  await expect(reseller).toHaveURL(/\/onboarding/);
  await completeOnboarding(reseller);
  await expect(reseller).toHaveURL(/\/lojas/);
  await connectMockStore(reseller, "Loja Atributos");

  await gotoHydrated(reseller, `/fornecedores/${supplierId}?query=${encodeURIComponent(SKU)}`);
  await reseller.getByRole("link", { name: "Publicar" }).first().click();
  await expect(reseller.getByRole("heading", { name: "Confira as fotos" })).toBeVisible();
  await waitForListingAi(reseller);
  await continueToText(reseller);
  await expect(reseller.getByLabel("Título")).toHaveValue(TITLE);
  await continueToPrice(reseller);
  // Cost + 50% (R$ 29,90) does not pay Mercado Livre's shipping: the price opens on the one
  // that leaves 30%.
  await expect(reseller.getByRole("button", { name: /recomendado$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await publishAndSeeListings(reseller);
  await expect(
    reseller.getByText("No ar na Loja Atributos", { exact: true }).filter({ visible: true }),
  ).toBeVisible({ timeout: STATUS_TIMEOUT });
  await expect(reseller.getByText(/Faltam (atributos obrigatórios|campos)/)).toHaveCount(0);
  await resellerContext.close();
});
