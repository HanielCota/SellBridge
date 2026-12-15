import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installProblemRecorder } from "@sellbridge/database/problem-recorder";
import { findSupplierPaymentAccount, listHeldPayments } from "@sellbridge/database/repositories";
import {
  orderItems,
  orders,
  orderShipments,
  organization,
  platformSettings,
  problemEvents,
  shipmentPayments,
  storeConnections,
  tenantProfile,
  supplierProducts,
  ticketOrders,
  tickets,
} from "@sellbridge/database/schema";
import { settleHeldPayment } from "@sellbridge/payments/asaas";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { and, eq, sql } from "drizzle-orm";
import { ASAAS_FIXTURE_REFUSED_CARD, E2E_ASAAS_ENV } from "./asaas.fixture";
import { requireEnvironmentVariable } from "./environment";
import { ADMIN_USER, DEMO_USER, gotoHydrated, signIn } from "./helpers";
import { e2eDatabase } from "./database";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

const database = e2eDatabase();
const accounts = supplierAccounts(database);
const PRODUCT = `Cesto de fibra e2e ${randomUUID().slice(0, 8)}`;
const orderIds: string[] = [];
const problemIds: string[] = [];

test.afterAll(async () => {
  // The fee test changes the platform settings: they go back to the defaults.
  await database.delete(platformSettings);
  // Tickets opened about the test orders go before the orders that pin them.
  for (const orderId of orderIds) {
    const pinned = await database
      .select({ ticketId: ticketOrders.ticketId })
      .from(ticketOrders)
      .where(eq(ticketOrders.orderId, orderId));
    for (const { ticketId } of pinned) {
      await database.delete(tickets).where(eq(tickets.id, ticketId));
    }
  }
  for (const problemId of problemIds) {
    await database.delete(problemEvents).where(eq(problemEvents.id, problemId));
  }
  // Orders first: their parcels hold the supplier in place.
  for (const orderId of orderIds) {
    await database.delete(orders).where(eq(orders.id, orderId));
  }
  await accounts.removeAll();
  await database.$client.end();
});

interface FakeAsaasCharge {
  id: string;
  billingType: string;
  deleted: boolean;
  value: number;
  split: { walletId: string; fixedValue: number }[];
}

/** Every charge the fake Asaas holds for a parcel, the removed ones too. */
async function asaasChargesOf(page: Page, reference: string): Promise<FakeAsaasCharge[]> {
  const response = await page.request.get(
    `/__e2e/asaas/test/cobrancas?externalReference=${encodeURIComponent(reference)}`,
  );
  const body: { data: FakeAsaasCharge[] } = await response.json();
  return body.data;
}

/** Picks the way to pay on the order page and presses the one pay button. */
async function payWith(reseller: Page, method: "Pix" | "Cartão de crédito"): Promise<void> {
  await reseller.getByRole("radio", { name: new RegExp(`^${method} `) }).check();
  await reseller
    .getByRole("button", { name: method === "Pix" ? "Pagar com Pix" : "Pagar com cartão" })
    .click();
}

/**
 * Pays the parcel by Pix in SellBridge's own dialog: the QR code and the copy code show, the
 * fake Asaas receives the Pix and the dialog closes by itself once the notice arrives.
 */
async function payByPixInDialog(reseller: Page, shipmentId: string): Promise<void> {
  await payWith(reseller, "Pix");
  const dialog = reseller.getByRole("dialog", { name: "Pagar com Pix" });
  await expect(dialog.getByRole("img", { name: /QR code do Pix de R\$\s80,99/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Copiar código Pix" })).toBeVisible();
  await expect(dialog.getByText(/asaas/i)).toHaveCount(0);
  const [payment] = await database
    .select({ id: shipmentPayments.id })
    .from(shipmentPayments)
    .where(eq(shipmentPayments.shipmentId, shipmentId));
  const open = (await asaasChargesOf(reseller, payment?.id ?? "")).find(
    (charge) => charge.billingType === "PIX" && !charge.deleted,
  );
  await reseller.request.get(`/__e2e/asaas/test/receber/${open?.id ?? "missing"}`);
  await expect(dialog).toHaveCount(0);
}

async function demoStore() {
  const [tenant] = await database
    .select()
    .from(organization)
    .where(eq(organization.slug, "ana-revendedora-demo"));
  const [store] = await database
    .select()
    .from(storeConnections)
    .where(eq(storeConnections.tenantId, tenant?.id ?? ""));
  if (tenant === undefined || store === undefined) {
    throw new Error("Seed demo missing");
  }
  return { tenantId: tenant.id, storeId: store.id };
}

/**
 * A paid sale of the demo reseller forwarded to the supplier: 2 baskets at R$ 40 each, plus the
 * shipping the buyer paid and the reseller owes Mercado Livre, when given.
 */
async function forwardedSale(
  supplierId: string,
  shippingCents = 0,
): Promise<{ orderId: string; shipmentId: string }> {
  const [product] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `CES-${randomUUID().slice(0, 8)}`,
      title: PRODUCT,
      costCents: 4_000,
      suggestedPriceCents: 9_900,
      stock: 6,
    })
    .returning({ id: supplierProducts.id });
  if (product === undefined) throw new Error("Product missing");
  const { tenantId, storeId } = await demoStore();
  const [order] = await database
    .insert(orders)
    .values({
      tenantId,
      storeConnectionId: storeId,
      externalOrderId: `E2E-AS-${randomUUID().slice(0, 8)}`,
      status: "paid",
      totalCents: 19_800 + shippingCents,
      sellerShippingCents: shippingCents,
      buyerName: "Paula Ribeiro",
      orderedAt: new Date(),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error("Order missing");
  orderIds.push(order.id);
  const [item] = await database
    .insert(orderItems)
    .values({
      tenantId,
      orderId: order.id,
      supplierProductId: product.id,
      title: "Cesto de fibra do revendedor",
      quantity: 2,
      unitPriceCents: 9_900,
      unitCostCents: 4_000,
    })
    .returning({ id: orderItems.id });
  if (item === undefined) throw new Error("Order item missing");
  const [shipment] = await database
    .insert(orderShipments)
    .values({
      tenantId,
      orderId: order.id,
      supplierId,
      status: "forwarded",
      address: {
        recipient: "Paula Ribeiro",
        street: "Rua das Flores",
        number: "10",
        complement: "",
        neighborhood: "Centro",
        city: "São Paulo",
        state: "SP",
        postalCode: "01001-000",
      },
      items: [{ orderItemId: item.id, title: PRODUCT, sku: "CES-E2E", quantity: 2 }],
    })
    .returning({ id: orderShipments.id });
  if (shipment === undefined) throw new Error("Shipment missing");
  return { orderId: order.id, shipmentId: shipment.id };
}

/** Opens the supplier's Asaas account in the three steps and sends the documents. */
async function openApprovedAsaasAccount(page: Page): Promise<void> {
  await gotoHydrated(page, "/fornecedor/painel/recebimentos");
  const card = page.getByRole("region", { name: /Receber com proteção/ });
  await expect(card.getByText("Falta abrir · você ainda não recebe")).toBeVisible();
  await card.getByRole("button", { name: "Abrir minha conta no Asaas" }).click();
  const dialog = page.getByRole("dialog", { name: "Abrir conta no Asaas" });
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByText("Informe os 14 caracteres do CNPJ")).toBeVisible();
  await dialog.getByLabel("Razão social").fill("Cestaria Proteção E2E Ltda");
  await dialog.getByRole("textbox", { name: "CNPJ" }).fill("11222333000181");
  await dialog.getByText("Limitada (LTDA)").click();
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByText("Etapa 2 de 3: Contato e endereço")).toBeVisible();
  await dialog.getByLabel("E-mail").fill("financeiro@cestaria.test");
  await dialog.getByLabel("Celular com DDD").fill("11987654321");
  await dialog.getByLabel("CEP").fill("01001000");
  await dialog.getByLabel("Rua").fill("Praça da Sé");
  await dialog.getByLabel("Número").fill("100");
  await dialog.getByLabel("Bairro").fill("Sé");
  await dialog.getByRole("button", { name: "Continuar" }).click();
  await dialog.getByLabel("Quanto entra por mês (R$)").fill("15.000,00");
  await dialog.getByRole("button", { name: "Abrir minha conta" }).click();
  await expect(card.getByText("Falta enviar os documentos")).toBeVisible();

  const [asaasPage] = await Promise.all([
    page.context().waitForEvent("page"),
    card.getByRole("link", { name: "Enviar documentos no Asaas" }).click(),
  ]);
  await asaasPage.getByRole("button", { name: "Enviar documentos" }).click();
  await expect(asaasPage.getByText("Conta aprovada.")).toBeVisible();
  await asaasPage.close();
  await page.reload();
  await expect(card.getByText(/✓ Aprovada ·/)).toBeVisible();
}

test("o fornecedor abre a conta Asaas e o revendedor paga com o dinheiro protegido", async ({
  page,
  browser,
}) => {
  const email = await accounts.signUp(page, "Cestaria Proteção E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Proteção E2E");
  const sale = await forwardedSale(supplierId);
  await openApprovedAsaasAccount(page);

  const reseller = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(reseller, DEMO_USER);
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await expect(
    reseller.getByText("Pagamento protegido: liberado ao fornecedor só depois da entrega"),
  ).toBeVisible();
  await expect(reseller.getByText(/boleto/i)).toHaveCount(0);
  await payByPixInDialog(reseller, sale.shipmentId);
  await expect(reseller.getByText(/Fornecedor pago ·/)).toBeVisible();
  await expect(reseller.getByText("R$ 80,99 pagos por Pix.")).toBeVisible();
  await reseller.context().close();

  const [payment] = await database
    .select()
    .from(shipmentPayments)
    .where(eq(shipmentPayments.shipmentId, sale.shipmentId));
  expect(payment).toMatchObject({ provider: "asaas", status: "approved", escrowStatus: "active" });
});

/** The phone and billing address the card's risk check needs, on the demo reseller. */
async function giveDemoCardHolderData(): Promise<() => Promise<void>> {
  const { tenantId } = await demoStore();
  const [before] = await database
    .select({ phone: tenantProfile.phone, billingAddress: tenantProfile.billingAddress })
    .from(tenantProfile)
    .where(eq(tenantProfile.tenantId, tenantId));
  await database
    .update(tenantProfile)
    .set({
      phone: "11987654321",
      billingAddress: {
        cep: "01001000",
        street: "Praça da Sé",
        number: "10",
        complement: "",
        neighborhood: "Sé",
        city: "São Paulo",
        state: "SP",
      },
    })
    .where(eq(tenantProfile.tenantId, tenantId));
  return async () => {
    await database
      .update(tenantProfile)
      .set({ phone: before?.phone ?? null, billingAddress: before?.billingAddress ?? null })
      .where(eq(tenantProfile.tenantId, tenantId));
  };
}

async function fillCard(dialog: Locator, number: string): Promise<void> {
  await dialog.getByLabel("Número do cartão").fill(number);
  await dialog.getByLabel("Nome impresso no cartão").fill("ANA R SOUZA");
  await dialog.getByLabel("Validade").fill("0531");
  await dialog.getByLabel("Código de segurança").fill("123");
}

test("o revendedor troca o Pix pelo cartão e o Asaas nunca oferece boleto", async ({
  page,
  browser,
}) => {
  const email = await accounts.signUp(page, "Cestaria Cartão E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Cartão E2E");
  const sale = await forwardedSale(supplierId);
  await openApprovedAsaasAccount(page);

  const restoreHolder = await giveDemoCardHolderData();
  const reseller = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(reseller, DEMO_USER);
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await payWith(reseller, "Pix");
  await expect(reseller.getByRole("dialog", { name: "Pagar com Pix" })).toBeVisible();
  await reseller.keyboard.press("Escape");
  await payWith(reseller, "Cartão de crédito");
  const dialog = reseller.getByRole("dialog", { name: "Pagar com cartão" });
  await expect(dialog.getByText(/boleto|parcela|asaas/i)).toHaveCount(0);
  // The bank's check uses the account's contact: it comes filled and stays editable.
  await expect(dialog.getByLabel("CPF ou CNPJ do dono do cartão")).toHaveValue("529.982.247-25");
  await expect(dialog.getByLabel("Celular com DDD")).toHaveValue("(11) 98765-4321");
  await expect(dialog.getByLabel("CEP")).toHaveValue("01001-000");
  await expect(dialog.getByLabel("Número do endereço")).toHaveValue("10");
  await fillCard(dialog, "4111 1111 1111 1112");
  await dialog.getByRole("button", { name: /^Pagar R\$\s82,12 à vista$/ }).click();
  await expect(dialog.getByText("Confira o número do cartão")).toBeVisible();
  await fillCard(dialog, ASAAS_FIXTURE_REFUSED_CARD);
  await dialog.getByRole("button", { name: /^Pagar R\$\s82,12 à vista$/ }).click();
  await expect(
    dialog.getByText("O banco recusou o cartão. Confira os dados ou use outro cartão."),
  ).toBeVisible();
  // Closing forgets the typed card: it is not there when the dialog opens again.
  await reseller.keyboard.press("Escape");
  await payWith(reseller, "Cartão de crédito");
  await expect(dialog.getByLabel("Número do cartão")).toHaveValue("");
  await fillCard(dialog, "4111 1111 1111 1111");
  await dialog.getByRole("button", { name: /^Pagar R\$\s82,12 à vista$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(reseller.getByText("R$ 82,12 pagos por cartão de crédito.")).toBeVisible();
  await reseller.context().close();
  await restoreHolder();

  const [payment] = await database
    .select()
    .from(shipmentPayments)
    .where(eq(shipmentPayments.shipmentId, sale.shipmentId));
  const charges = await asaasChargesOf(page, payment?.id ?? "");
  expect(charges.map((charge) => [charge.billingType, charge.deleted])).toEqual([
    ["PIX", true],
    ["CREDIT_CARD", false],
  ]);
});

test("a parte do SellBridge sai só do valor dos produtos, nunca do frete", async ({
  page,
  browser,
}) => {
  const email = await accounts.signUp(page, "Cestaria Frete E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Frete E2E");
  const sale = await forwardedSale(supplierId, 2_390);
  await openApprovedAsaasAccount(page);

  const reseller = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(reseller, DEMO_USER);
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await payByPixInDialog(reseller, sale.shipmentId);
  await expect(reseller.getByText(/Fornecedor pago ·/)).toBeVisible();
  await reseller.context().close();

  const [payment] = await database
    .select()
    .from(shipmentPayments)
    .where(eq(shipmentPayments.shipmentId, sale.shipmentId));
  const charges = await asaasChargesOf(page, payment?.id ?? "");
  expect(payment).toMatchObject({
    amountCents: 8_000,
    platformFeeCents: 320,
    platformFeeBasisPoints: 400,
  });
  // The reseller pays the Pix fee on top; the 4% stays on the products only.
  expect(payment?.payerFeeCents).toBe(99);
  expect(charges.map((charge) => [charge.value, charge.split])).toEqual([
    [80.99, [{ walletId: expect.any(String), fixedValue: 3.2 }]],
  ]);
});

test("a taxa do SellBridge é fixa: o admin não tem campo para mudá-la", async ({ page }) => {
  await signIn(page, ADMIN_USER);

  await gotoHydrated(page, "/admin/configuracoes");

  await expect(page.getByRole("region", { name: "Aprovação de fornecedor novo" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Taxa do SellBridge nos pagamentos" })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Taxa (%)")).toHaveCount(0);
});

test("o revendedor vê por que o pagamento protegido está voltando", async ({ page, browser }) => {
  const email = await accounts.signUp(page, "Cestaria Devolução E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Devolução E2E");
  const sale = await forwardedSale(supplierId);
  const [payment] = await database
    .insert(shipmentPayments)
    .values({
      shipmentId: sale.shipmentId,
      supplierId,
      provider: "asaas",
      status: "approved",
      amountCents: 8_000,
      platformFeeCents: 80,
      platformFeeBasisPoints: 100,
      providerPaymentId: `pay_${randomUUID()}`,
      paidAt: new Date(),
      escrowId: `esc_${randomUUID()}`,
      escrowStatus: "active",
      refundReason: "not_dispatched",
      refundRequestedAt: new Date(),
    })
    .returning({ id: shipmentPayments.id });
  if (payment === undefined) throw new Error("Payment missing");

  const reseller = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(reseller, DEMO_USER);
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await expect(reseller.getByText("Devolução em andamento")).toBeVisible();
  await expect(
    reseller.getByText(
      "O fornecedor não postou o envio no prazo. Estamos devolvendo R$ 80,00 para você.",
    ),
  ).toBeVisible();

  await database
    .update(shipmentPayments)
    .set({ status: "refunded" })
    .where(eq(shipmentPayments.id, payment.id));
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await expect(reseller.getByText(/Pagamento devolvido ·/)).toBeVisible();
  await expect(
    reseller.getByText("O fornecedor não postou o envio no prazo. Devolvemos R$ 80,00 para você."),
  ).toBeVisible();
  await reseller.context().close();
});

/**
 * Runs the worker's settlement of one held payment against the fake Asaas, recording problems
 * the way the worker does. Returns what it decided and the problem it left for the team.
 */
async function settleLikeTheWorker(baseURL: string, shipmentId: string) {
  const recorder = installProblemRecorder(database, { service: "worker" });
  const held = (await listHeldPayments(database, { limit: 500 })).find(
    (candidate) => candidate.payment.shipmentId === shipmentId,
  );
  if (held === undefined) throw new Error("Held payment missing");
  const account = await findSupplierPaymentAccount(database, {
    supplierId: held.payment.supplierId,
    provider: "asaas",
  });
  if (account === null) throw new Error("Asaas account missing");
  const outcome = await settleHeldPayment(
    {
      database,
      cipher: createTokenCipher(requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY")),
      settings: {
        apiUrl: new URL("/__e2e/asaas/v3", baseURL).href,
        apiKey: E2E_ASAAS_ENV.ASAAS_API_KEY,
        walletId: E2E_ASAAS_ENV.ASAAS_WALLET_ID,
        webhookToken: E2E_ASAAS_ENV.ASAAS_WEBHOOK_TOKEN,
      },
    },
    { account, held, now: new Date() },
  );
  await recorder.flush();
  recorder.stop();
  const [problem] = await database
    .select({ id: problemEvents.id, message: problemEvents.message })
    .from(problemEvents)
    .where(
      and(
        eq(problemEvents.event, "asaas.refund_refused"),
        sql`${problemEvents.context}->>'shipmentPaymentId' = ${held.payment.id}`,
      ),
    );
  if (problem !== undefined) problemIds.push(problem.id);
  return { outcome, problem };
}

test("a devolução de um Pix que o Asaas recusa vai para a equipe e o revendedor pede por chamado", async ({
  page,
  browser,
  baseURL,
}) => {
  // Opens an Asaas account, pays, settles, then walks admin and reseller to the ticket: on a
  // busy CI run it outlives the default 60 s, so it gets the slow budget.
  test.slow();
  const email = await accounts.signUp(page, "Cestaria Pix Manual E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Pix Manual E2E");
  const sale = await forwardedSale(supplierId);
  await openApprovedAsaasAccount(page);

  const reseller = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(reseller, DEMO_USER);
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await payByPixInDialog(reseller, sale.shipmentId);
  await expect(reseller.getByText("R$ 80,99 pagos por Pix.")).toBeVisible();

  // The parcel is cancelled before the supplier accepts: the rule gives the money back.
  await database
    .update(orderShipments)
    .set({ status: "cancelled" })
    .where(eq(orderShipments.id, sale.shipmentId));
  const { outcome, problem } = await settleLikeTheWorker(baseURL ?? "", sale.shipmentId);
  expect(outcome).toEqual({ kind: "refund_refused" });
  expect(problem?.message).toMatch(
    /^Devolução manual: o Asaas não devolveu sozinho R\$\s80,99 pagos por Pix\. Alguém da equipe devolve ao revendedor pelo Asaas até \d{2}\/\d{2}\/\d{4}/,
  );

  const admin = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(admin, ADMIN_USER);
  await gotoHydrated(admin, `/admin/problemas/${problem?.id}`);
  await expect(
    admin.getByRole("heading", { name: "Devolução manual de R$ 80,99", exact: true }),
  ).toBeVisible();
  await expect(
    admin.getByText(/Devolva até \d{2}\/\d{2}\/\d{4}\. Depois dessa data/),
  ).toBeVisible();
  await expect(admin.getByText("Conta Asaas do fornecedor Cestaria Pix Manual E2E")).toBeVisible();
  await expect(admin.getByText(/Solicitar estorno/).first()).toBeVisible();
  await expect(admin.getByText(/ainda não abriu chamado sobre este pedido/)).toBeVisible();

  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await expect(
    reseller.getByText(
      /O envio foi cancelado\. Quem devolve os R\$\s80,99 é a equipe do SellBridge\./,
    ),
  ).toBeVisible();
  await expect(reseller.getByText(/não aceitou devolver/)).toHaveCount(0);
  await reseller.getByRole("link", { name: "Pedir a devolução à equipe" }).click();
  await expect(reseller.getByRole("heading", { name: "Novo chamado" })).toBeVisible();
  await expect(reseller.getByRole("textbox").first()).toHaveValue(
    /Quero de volta os R\$\s80,99 que paguei ao fornecedor no pedido E2E-AS-/,
  );
  await reseller.getByRole("button", { name: "Enviar chamado" }).click();
  await expect(reseller).toHaveURL(/\/suporte\/[0-9a-f-]{36}/);
  const ticketUrl = new URL(reseller.url()).pathname;

  // With the ticket open, the order leads to it instead of opening a second one.
  await gotoHydrated(reseller, `/pedidos/${sale.orderId}`);
  await expect(reseller.getByRole("link", { name: "Pedir a devolução à equipe" })).toHaveCount(0);
  await expect(reseller.getByText(/Você já tem um chamado aberto sobre este pedido/)).toBeVisible();
  await expect(reseller.getByRole("link", { name: "Ver o chamado deste pedido" })).toHaveAttribute(
    "href",
    new RegExp(`^${ticketUrl}`),
  );
  await admin.reload();
  await admin.getByRole("link", { name: "Abrir o chamado do revendedor" }).click();
  // The team's own ticket page, not the reseller's: it opens the conversation the reseller sent.
  await expect(admin).toHaveURL(new RegExp(`/admin/chamados${ticketUrl.replace("/suporte", "")}`));
  await expect(
    admin.getByText(/Quero de volta os R\$\s80,99 que paguei ao fornecedor/).first(),
  ).toBeVisible();
  await reseller.context().close();
  await admin.context().close();
});

/** A paid Asaas parcel whose money is held, and the problem asking the team to decide. */
async function heldPaymentProblem(supplierId: string): Promise<string> {
  const sale = await forwardedSale(supplierId);
  const [payment] = await database
    .insert(shipmentPayments)
    .values({
      shipmentId: sale.shipmentId,
      supplierId,
      provider: "asaas",
      status: "approved",
      amountCents: 8_000,
      platformFeeCents: 80,
      platformFeeBasisPoints: 100,
      providerPaymentId: `pay_${randomUUID()}`,
      paidAt: new Date(),
      escrowId: `esc_${randomUUID()}`,
      escrowStatus: "active",
      escrowExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    })
    .returning({ id: shipmentPayments.id });
  if (payment === undefined) throw new Error("Payment missing");
  const now = new Date();
  const [problem] = await database
    .insert(problemEvents)
    .values({
      service: "worker",
      area: "payments",
      event: "asaas.held_payment_needs_decision",
      message:
        "Pagamento protegido de R$ 80,00 precisa de uma decisão: o revendedor abriu uma devolução.",
      fingerprint: `e2e-${randomUUID()}`,
      context: { shipmentPaymentId: payment.id },
      firstSeenAt: now,
      lastSeenAt: now,
    })
    .returning({ id: problemEvents.id });
  if (problem === undefined) throw new Error("Problem missing");
  problemIds.push(problem.id);
  return problem.id;
}

test("a equipe devolve ao revendedor um pagamento protegido sem regra", async ({
  page,
  browser,
}) => {
  const email = await accounts.signUp(page, "Cestaria Decisão E2E");
  const supplierId = await giveTestBrand(database, email, "Cestaria Decisão E2E");
  const problemId = await heldPaymentProblem(supplierId);

  const admin = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(admin, ADMIN_USER);
  await gotoHydrated(admin, `/admin/problemas/${problemId}`);
  await expect(
    admin.getByRole("heading", { name: "Pagamento protegido de R$ 80,00", exact: true }),
  ).toBeVisible();
  await expect(admin.getByText(/o Asaas libera ao fornecedor sozinho./)).toBeVisible();
  await admin.getByRole("button", { name: "Devolver ao revendedor" }).click();
  const confirm = admin.getByRole("dialog", { name: "Devolver o pagamento ao revendedor?" });
  await expect(confirm.getByText(/R\$\s80,00 voltam para o revendedor pelo Asaas/)).toBeVisible();
  await confirm.getByRole("button", { name: "Devolver ao revendedor" }).click();
  await expect(admin.getByText(/A equipe decidiu devolver ao revendedor/)).toBeVisible();
  await expect(admin.getByRole("button", { name: "Liberar ao fornecedor" })).toHaveCount(0);
  await admin.context().close();
});
