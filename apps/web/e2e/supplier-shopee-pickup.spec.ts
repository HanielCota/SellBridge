import { randomInt, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFile } from "node:fs/promises";
import { PDFDocument, PDFName, PDFString } from "@cantoo/pdf-lib";
import { expect, type Page, test } from "@playwright/test";
import {
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  organization,
  storeConnections,
  supplierProducts,
  suppliers,
} from "@sellbridge/database/schema";
import { suggestedTaxDefaults } from "@sellbridge/shared/supplier-fiscal";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { gotoHydrated } from "./helpers";
import { tokenCipher } from "./marketplaces.server";
import {
  E2E_SHOPEE_DROPOFF_PREFIX,
  E2E_SHOPEE_NO_PICKUP_PREFIX,
  E2E_SHOPEE_NO_TRACKING_PREFIX,
  E2E_SHOPEE_ORDER_PREFIX,
  E2E_SHOPEE_SHOP_ID,
  E2E_SHOPEE_SLOW_DOCUMENT_PREFIX,
  E2E_SHOPEE_SUPPLIER_ADDRESS,
  E2E_SHOPEE_TRACKING_CODE,
} from "./shopee.fixture";
import { STAND_IN_NOTE_KEY } from "./label-pdf.fixture";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

/** Each page of the saved file: the stand-in label it carries, or null (the picking list). */
async function savedPages(path: string): Promise<(string | null)[]> {
  const document = await PDFDocument.load(await readFile(path));
  return document.getPages().map((page) => {
    const note = page.node.get(PDFName.of(STAND_IN_NOTE_KEY));
    return note instanceof PDFString ? note.decodeText() : null;
  });
}

const database = e2eDatabase();
const accounts = supplierAccounts(database);
const RUN = randomUUID().slice(0, 6);
const BUYER = `Ana Shopee ${RUN}`;
const SHOP_NAME = `Loja Shopee ${RUN}`;
const DAY_MILLISECONDS = 86_400_000;
const tenantIds: string[] = [];

test.afterAll(async () => {
  for (const tenantId of tenantIds) {
    await database.delete(orders).where(eq(orders.tenantId, tenantId));
    await database.delete(storeConnections).where(eq(storeConnections.tenantId, tenantId));
    await database.delete(organization).where(eq(organization.id, tenantId));
  }
  await accounts.removeAll();
  await database.$client.end();
});

async function createResellerStore() {
  const tenantId = randomUUID();
  await database.insert(organization).values({
    id: tenantId,
    name: `Revenda Shopee ${RUN}`,
    slug: `revenda-shopee-${RUN}`,
    createdAt: new Date(),
  });
  tenantIds.push(tenantId);
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId,
      marketplace: "shopee",
      externalShopId: E2E_SHOPEE_SHOP_ID,
      shopName: SHOP_NAME,
      accessTokenEnc: tokenCipher.encrypt("e2e-shopee-token"),
    })
    .returning({ id: storeConnections.id });
  if (store === undefined) throw new Error("Store missing");
  return { tenantId, storeId: store.id };
}

// The stand-in answers for one shop, and a shop has one live store: the tests share it.
let sharedResellerStore: ReturnType<typeof createResellerStore> | null = null;

function resellerStore() {
  sharedResellerStore ??= createResellerStore();
  return sharedResellerStore;
}

async function insertSale(
  place: { tenantId: string; storeId: string; supplierId: string; productId: string },
  orderPrefix: string,
) {
  const externalOrderId = `${orderPrefix}${randomInt(10_000_000, 90_000_000)}`;
  const [order] = await database
    .insert(orders)
    .values({
      tenantId: place.tenantId,
      storeConnectionId: place.storeId,
      externalOrderId,
      status: "paid",
      totalCents: 8_990,
      buyerName: BUYER,
      orderedAt: new Date(),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error("Order missing");
  const [item] = await database
    .insert(orderItems)
    .values({
      tenantId: place.tenantId,
      orderId: order.id,
      supplierProductId: place.productId,
      title: "Vestido midi",
      quantity: 1,
      unitPriceCents: 8_990,
      unitCostCents: 4_000,
    })
    .returning({ id: orderItems.id });
  if (item === undefined) throw new Error("Order item missing");
  await database.insert(orderShipments).values({
    tenantId: place.tenantId,
    orderId: order.id,
    supplierId: place.supplierId,
    status: "ready",
    dispatchDeadlineAt: new Date(Date.now() + 3 * DAY_MILLISECONDS),
    address: {
      recipient: BUYER,
      street: "Rua das Palmeiras",
      number: "20",
      complement: "",
      neighborhood: "Centro",
      city: "Santos",
      state: "SP",
      postalCode: "11010-000",
    },
    items: [{ orderItemId: item.id, title: "Vestido midi", sku: "VES-MID", quantity: 1 }],
  });
  return externalOrderId;
}

async function supplierWithSales(page: Page, orderPrefixes: readonly string[]) {
  const email = await accounts.signUp(page, `Ateliê ${RUN}`);
  const supplierId = await giveTestBrand(database, email, `Ateliê ${RUN}`);
  await database
    .update(suppliers)
    .set({
      fiscalProfile: {
        cnpj: "11.222.333/0001-81",
        legalName: "Ateliê Divinópolis Confecções Ltda",
        stateRegistration: "062.307.904/0081",
        regime: "simples",
        address: E2E_SHOPEE_SUPPLIER_ADDRESS,
        defaults: suggestedTaxDefaults("simples"),
      },
    })
    .where(eq(suppliers.id, supplierId));
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `VES-${RUN}-${randomInt(1000, 9999)}`,
      title: "Vestido midi",
      costCents: 4_000,
      suggestedPriceCents: 8_990,
      stock: 5,
    })
    .returning({ id: supplierProducts.id });
  if (product === undefined) throw new Error("Product missing");
  const store = await resellerStore();
  const orderNumbers: string[] = [];
  for (const orderPrefix of orderPrefixes) {
    orderNumbers.push(
      await insertSale({ ...store, supplierId, productId: product.id }, orderPrefix),
    );
  }
  await gotoHydrated(page, `/fornecedor/painel/pedidos?query=${encodeURIComponent(BUYER)}`);
  return orderNumbers;
}

async function supplierWithSale(page: Page, orderPrefix: string) {
  const [orderNumber] = await supplierWithSales(page, [orderPrefix]);
  if (orderNumber === undefined) throw new Error("Sale missing");
  return orderNumber;
}

async function askForLabel(page: Page, orderNumber: string) {
  await page
    .getByRole("button", { name: `Pedido ${orderNumber}` })
    .filter({ visible: true })
    .click();
  const popupPromise = page.waitForEvent("popup");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Imprimir etiqueta do marketplace" })
    .click();
  return popupPromise;
}

test("o fornecedor confirma a coleta no endereço dele antes da etiqueta da Shopee", async ({
  page,
}) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_ORDER_PREFIX);

  const popup = await askForLabel(page, orderNumber);

  await expect(
    popup.getByRole("heading", { name: "Confirme onde a transportadora vai buscar o pacote" }),
  ).toBeVisible();
  await expect(popup.getByText("Rua Goiás, 120")).toBeVisible();
  await expect(popup.getByText("Avenida Paulista")).toHaveCount(0);
  const labelResponse = popup.waitForEvent("response", (response) =>
    response.url().includes("/etiqueta"),
  );
  await popup.getByRole("button", { name: "Confirmar coleta e gerar etiqueta" }).click();
  const response = await labelResponse;

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
});

test("sem o endereço do fornecedor na Shopee, nenhuma coleta é agendada e o aviso diz o que cadastrar", async ({
  page,
}) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_NO_PICKUP_PREFIX);

  const popup = await askForLabel(page, orderNumber);

  await expect(
    popup.getByRole("heading", { name: "Falta o endereço de coleta na Shopee" }),
  ).toBeVisible();
  await expect(popup.getByText("CEP 35500-024")).toBeVisible();
  await expect(popup.getByText("Nenhuma coleta foi agendada.", { exact: false })).toBeVisible();
});

test("o fornecedor imprime juntas as etiquetas da Shopee, gera de novo a que demorou, e a que pede coleta fica de fora com o motivo", async ({
  page,
}) => {
  const [dropOff, pickup, slow, nextDropOff, lastDropOff] = await supplierWithSales(page, [
    E2E_SHOPEE_DROPOFF_PREFIX,
    E2E_SHOPEE_ORDER_PREFIX,
    E2E_SHOPEE_SLOW_DOCUMENT_PREFIX,
    E2E_SHOPEE_DROPOFF_PREFIX,
    E2E_SHOPEE_DROPOFF_PREFIX,
  ]);
  if ([dropOff, pickup, slow, nextDropOff, lastDropOff].some((order) => order === undefined)) {
    throw new Error("Sales missing");
  }

  for (const orderNumber of [dropOff, pickup, slow]) {
    await page
      .getByRole("checkbox", { name: `Selecionar pedido ${orderNumber}` })
      .filter({ visible: true })
      .check();
  }
  await page.getByRole("button", { name: "Imprimir etiquetas (3)" }).click();
  const printDialog = page.getByRole("dialog");
  await expect(printDialog.getByText("ficam como “pronto para envio” na Shopee")).toBeVisible();
  const firstFile = page.waitForEvent("download");
  await printDialog.getByRole("button", { name: "Imprimir 3 etiquetas" }).click();

  await expect(page.getByText("1 etiqueta pronta, 2 não vieram")).toBeVisible();
  await expect(page.getByText(`Pedido ${pickup}:`)).toBeVisible();
  await expect(page.getByText("abra o pedido para confirmar a coleta")).toBeVisible();
  // The file saves on its own: the picking list, then the one label that came.
  const first = await firstFile;
  expect(first.suggestedFilename()).toBe("etiquetas-1-pedido.pdf");
  expect(await savedPages(await first.path())).toEqual([null, `Etiqueta Shopee ${dropOff}`]);

  // The label Shopee left processing comes on a new document, without selecting it again.
  const renewedFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Gerar de novo a que a Shopee não terminou" }).click();
  await expect(page.getByText("2 etiquetas prontas, 1 não veio")).toBeVisible();
  const renewed = await renewedFile;
  expect(renewed.suggestedFilename()).toBe("etiquetas-geradas-de-novo-1-pedido.pdf");
  expect(await savedPages(await renewed.path())).toEqual([null, `Etiqueta Shopee ${slow}`]);

  // Starting a new batch replaces the previous result even if it is still open.
  for (const orderNumber of [nextDropOff, lastDropOff]) {
    await page
      .getByRole("checkbox", { name: `Selecionar pedido ${orderNumber}` })
      .filter({ visible: true })
      .check();
  }
  await page.getByRole("button", { name: "Imprimir etiquetas (2)" }).click();
  const nextFile = page.waitForEvent("download", { timeout: 15_000 });
  await printDialog.getByRole("button", { name: "Imprimir 2 etiquetas" }).click();
  const next = await nextFile;
  expect(next.suggestedFilename()).toBe("etiquetas-2-pedidos.pdf");
  const nextPages = await savedPages(await next.path());
  expect(nextPages).toHaveLength(3);
  expect(nextPages[0]).toBeNull();
  expect(nextPages).toEqual(
    expect.arrayContaining([`Etiqueta Shopee ${nextDropOff}`, `Etiqueta Shopee ${lastDropOff}`]),
  );
});

/** What the database keeps of the parcel of one order. */
async function savedParcel(orderNumber: string) {
  const [parcel] = await database
    .select({
      status: orderShipments.status,
      carrier: orderShipments.carrier,
      trackingCode: orderShipments.trackingCode,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .where(eq(orders.externalOrderId, orderNumber));
  return parcel;
}

async function openParcel(page: Page, orderNumber: string) {
  await page
    .getByRole("button", { name: `Pedido ${orderNumber}` })
    .filter({ visible: true })
    .click();
  const dialog = page.getByRole("dialog");
  return {
    dialog,
    carrier: dialog.getByLabel("Transportadora"),
    code: dialog.getByLabel("Código de rastreio"),
    ship: dialog.getByRole("button", { name: "Marcar como enviado", exact: true }),
  };
}

test("o pacote da Shopee abre com transportadora e código preenchidos e sai sem digitar nada", async ({
  page,
}) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_DROPOFF_PREFIX);

  const parcel = await openParcel(page, orderNumber);

  await expect(parcel.code).toHaveValue(E2E_SHOPEE_TRACKING_CODE);
  await expect(parcel.carrier).toHaveValue("Envio da Shopee");
  await expect(parcel.dialog.getByText("Veio da Shopee: confira")).toBeVisible();
  await parcel.ship.click();
  await expect
    .poll(() => savedParcel(orderNumber))
    .toEqual({
      status: "shipped",
      carrier: "Envio da Shopee",
      trackingCode: E2E_SHOPEE_TRACKING_CODE,
    });
});

test("o código digitado pelo fornecedor vale mais que o da Shopee", async ({ page }) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_DROPOFF_PREFIX);
  // The read answers only after the supplier typed: it must not replace what is in the field.
  const supplier = new EventEmitter();
  const typed = once(supplier, "typed");
  await page.route(/_serverFn/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(E2E_SHOPEE_TRACKING_CODE)) {
      await typed;
    }
    await route.fulfill({ response, body });
  });

  const parcel = await openParcel(page, orderNumber);
  await expect(parcel.dialog.getByText("Buscando o código...")).toBeVisible();
  await parcel.code.fill("BR123456789XX");
  supplier.emit("typed");
  await page.unrouteAll({ behavior: "wait" });
  await expect(parcel.dialog.getByText("Buscando o código...")).toBeHidden();

  await expect(parcel.code).toHaveValue("BR123456789XX");
  await parcel.ship.click();
  await expect
    .poll(() => savedParcel(orderNumber))
    .toEqual({ status: "shipped", carrier: "Envio da Shopee", trackingCode: "BR123456789XX" });
});

test("sem código na Shopee, o campo diz o motivo, o pacote não sai vazio e dá para digitar", async ({
  page,
}) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_NO_TRACKING_PREFIX);
  const reason = "A Shopee ainda não liberou o código de rastreio deste pacote.";

  const parcel = await openParcel(page, orderNumber);

  await expect(parcel.dialog.getByText(reason)).toBeVisible();
  await expect(parcel.code).toHaveValue("");
  await parcel.ship.click();
  await expect(parcel.dialog.getByRole("alert").filter({ hasText: reason })).toBeVisible();
  expect((await savedParcel(orderNumber))?.status).toBe("ready");
  await parcel.code.fill("BR123456789XX");
  await parcel.ship.click();
  await expect
    .poll(() => savedParcel(orderNumber))
    .toEqual({ status: "shipped", carrier: "Envio da Shopee", trackingCode: "BR123456789XX" });
});

test("o motivo da recusa some quando o código da Shopee chega sozinho", async ({ page }) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_NO_TRACKING_PREFIX);
  const parcel = await openParcel(page, orderNumber);
  await parcel.ship.click();
  const refusal = parcel.dialog.getByRole("alert").filter({ hasText: "ainda não liberou" });
  await expect(refusal).toBeVisible();

  const [order] = await database
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.externalOrderId, orderNumber));
  if (order === undefined) throw new Error("Order missing");
  await database
    .update(orderShipments)
    .set({ trackingCode: E2E_SHOPEE_TRACKING_CODE })
    .where(eq(orderShipments.orderId, order.id));

  // The open panel reads the parcel again every 15 seconds.
  await expect(parcel.code).toHaveValue(E2E_SHOPEE_TRACKING_CODE, { timeout: 25_000 });
  await expect(refusal).toBeHidden();
});

test("a recusa que chega com a janela já fechada ainda é avisada", async ({ page }) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_NO_TRACKING_PREFIX);
  const parcel = await openParcel(page, orderNumber);
  await expect(parcel.dialog.getByText("ainda não liberou")).toBeVisible();
  const supplier = new EventEmitter();
  const closed = once(supplier, "closed");
  await page.route(/_serverFn/, async (route) => {
    if (route.request().method() === "POST") {
      await closed;
    }
    await route.continue();
  });

  await parcel.ship.click();
  await expect(parcel.ship).toBeDisabled();
  // A code typed now would not go with the request that already left.
  await expect(parcel.code).toBeEditable({ editable: false });
  await page.keyboard.press("Escape");
  await expect(parcel.dialog).toBeHidden();
  supplier.emit("closed");

  await expect(page.getByText("ainda não liberou o código de rastreio")).toBeVisible();
});

test("tentar de novo depois da conexão cair não envia o pacote duas vezes", async ({ page }) => {
  const orderNumber = await supplierWithSale(page, E2E_SHOPEE_DROPOFF_PREFIX);
  let droppedAnswers = 0;
  await page.route(/_serverFn/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const isDispatch = route.request().method() === "POST" && body.includes("statusChanged");
    if (body.includes(E2E_SHOPEE_TRACKING_CODE) || (isDispatch && droppedAnswers === 0)) {
      droppedAnswers += isDispatch ? 1 : 0;
      await route.abort();
      return;
    }
    await route.fulfill({ response, body });
  });
  const parcel = await openParcel(page, orderNumber);
  await expect(parcel.dialog.getByText("Sem conexão")).toBeVisible();
  await parcel.dialog.getByLabel("Observação da etapa (opcional)").fill("Deixei na agência");

  await parcel.ship.click();
  await expect(parcel.dialog.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await parcel.ship.click();

  await expect(page.getByText("Envio atualizado")).toBeVisible();
  const steps = await database
    .select({ note: shipmentEvents.note })
    .from(shipmentEvents)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentEvents.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .where(eq(orders.externalOrderId, orderNumber));
  expect(steps).toEqual([{ note: "Deixei na agência" }]);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
