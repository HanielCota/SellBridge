import { schema } from "@sellbridge/database";
import {
  BUYER_DOCUMENT_NOT_GIVEN_PROBLEM,
  BUYER_DOCUMENT_UNREADABLE_PROBLEM,
  ERP_NOTE_UNCONFIRMED_PROBLEM,
  queueNewShipmentInvoices,
  requeueNotesAwaitingReseller,
  retrySupplierShipmentInvoice,
  upsertErpConnection,
} from "@sellbridge/database/repositories";
import {
  createInvoiceScenario,
  TEST_INVOICE_ADDRESS,
} from "@sellbridge/database/testing/shipment-invoice";
import type { BuyerBilling } from "@sellbridge/marketplaces";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import {
  MAX_INVOICE_ATTEMPTS,
  RESELLER_REGISTRATION_MISSING_PROBLEM,
} from "@sellbridge/shared/supplier-invoice";
import { createBlingRateLimiter } from "@sellbridge/marketplaces/bling";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createWorkerTestEnvironment } from "../testing/fixtures.ts";
import { createErpInvoiceProcessor } from "./erp-invoice-issue.ts";
import { DRAFT_FOR_SOMEONE_ELSE_PROBLEM, UNSENT_NOTE_IN_ERP_PROBLEM } from "./erp-invoice-steps.ts";

const { database, cipher } = createWorkerTestEnvironment();
const credentials = { clientId: "id", clientSecret: "secret" };
const cleanups: (() => Promise<void>)[] = [];

const PERSON: BuyerBilling = {
  documentType: "CPF",
  document: "52998224725",
  name: "Maria Silva",
  stateRegistration: null,
};
const ACCESS_KEY = "31261111222333000181550010000012341000012345";
const DANFE_URL = "https://www.bling.com.br/doc.view.php?id=abc";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestUrl(input: Parameters<typeof fetch>[0]): URL {
  if (typeof input === "string") {
    return new URL(input);
  }
  return input instanceof URL ? input : new URL(input.url);
}

interface FakeBlingOptions {
  sku: string;
  /** The CFOP Bling's rules put on the generated note. */
  cfop?: string;
  /** Answers given once, before the normal one, keyed by "METHOD /path". */
  failOnce?: Record<string, Response>;
  /** The first "gerar-nfe" makes the note, but its answer is lost (Bling times out). */
  loseFirstGeneratedNote?: boolean;
  /** The buyer is already a contact (id 78) in Bling, with this address. */
  knownContactAddress?: Record<string, string>;
  /** SEFAZ never answers the sent note (Bling keeps it "waiting for the protocol"). */
  sefazSilent?: boolean;
  /** The CNPJ Bling holds for the account; the supplier's own (Marca) by default. */
  companyCnpj?: string | null;
  /** The `situacao` of a note (id 777) the supplier issued by hand for this order. */
  issuedByHand?: number;
  issuedByHandDocument?: string;
  /** The name Bling holds on the note issued by hand (id 777). */
  issuedByHandName?: string;
  existingRecipientDocument?: string;
  /** Bling already holds this order's sale order and draft note, with this price per unit. */
  draftUnitPrice?: number;
  /** The note's total in Bling, when freight or taxes go on top of the products. */
  noteTotal?: number;
  /** The supplier's outgoing notes issued since the order, listed by date. */
  notesSince?: readonly NoteSince[];
}

/** A note in the supplier's Bling, without the order number, as the date listing finds it. */
interface NoteSince {
  id: number;
  situacao: number;
  nome: string;
  valorNota?: number;
  itens?: { codigo: string; quantidade: number }[];
}

const BLING_PAGE = 100;

function noteSinceDetail(note: NoteSince) {
  return {
    situacao: note.situacao,
    numero: String(note.id),
    serie: 1,
    chaveAcesso: ACCESS_KEY,
    linkDanfe: DANFE_URL,
    valorNota: note.valorNota,
    contato: { nome: note.nome },
    itens: (note.itens ?? []).map((line) => ({ ...line, cfop: "5102" })),
  };
}

/** The date listing and the detail of the notes issued since the order, or undefined. */
function notesSinceAnswer(url: URL, notes: readonly NoteSince[]): Response | undefined {
  if (url.pathname === "/Api/v3/nfe" && url.searchParams.has("dataEmissaoInicial")) {
    const page = Number(url.searchParams.get("pagina") ?? "1");
    const listed = notes.slice((page - 1) * BLING_PAGE, page * BLING_PAGE);
    return json(200, {
      data: listed.map((note) => ({
        id: note.id,
        situacao: note.situacao,
        contato: { nome: note.nome },
      })),
    });
  }
  const detail = notes.find((note) => url.pathname === `/Api/v3/nfe/${note.id}`);
  return detail === undefined ? undefined : json(200, { data: noteSinceDetail(detail) });
}

/** What the scenario's supplier charges the reseller per unit, in reais; the buyer paid 49.90. */
const SUPPLIER_UNIT_PRICE = 20;

const saleOrderBodySchema = z.object({ itens: z.array(z.object({ valor: z.number() })).min(1) });

/** Bling makes the note with the price the sale order came with. */
function orderedUnitPrice(body: unknown): number {
  const order = saleOrderBodySchema.parse(JSON.parse(String(body)));
  return order.itens[0]?.valor ?? 0;
}

/** A Bling account in SEFAZ homologation, faked over HTTP: no real call ever leaves the test. */
function fakeBling(options: FakeBlingOptions) {
  let sent = false;
  let generated = options.draftUnitPrice !== undefined;
  let unitPrice = options.draftUnitPrice ?? SUPPLIER_UNIT_PRICE;
  let contactDocument = options.existingRecipientDocument;
  const failures = new Map(Object.entries(options.failOnce ?? {}));
  function noteAnswer() {
    // The reseller (the recipient) is in the supplier's state, MG: an in-state sale.
    const itens = [
      { codigo: options.sku, cfop: options.cfop ?? "5102", quantidade: 2, valor: unitPrice },
    ];
    const contato = { numeroDocumento: contactDocument };
    if (!sent) {
      return { situacao: 1, itens, contato, valorNota: options.noteTotal ?? unitPrice * 2 };
    }
    if (options.sefazSilent === true) {
      return { situacao: 8, itens };
    }
    return {
      situacao: 5,
      numero: "1234",
      serie: 1,
      chaveAcesso: ACCESS_KEY,
      linkDanfe: DANFE_URL,
      itens,
      contato,
    };
  }
  const routes: Record<string, () => Response> = {
    "GET /Api/v3/empresas/me/dados-basicos": () =>
      json(200, {
        data: { id: "company-1", cnpj: options.companyCnpj ?? "11.222.333/0001-81" },
      }),
    "GET /Api/v3/contatos": () =>
      json(200, { data: options.knownContactAddress === undefined ? [] : [{ id: 78 }] }),
    "GET /Api/v3/contatos/78": () =>
      json(200, {
        data: {
          id: 78,
          nome: "Maria Silva",
          situacao: "A",
          tipo: "F",
          telefone: "11 3333-4444",
          endereco: { geral: options.knownContactAddress, cobranca: { cep: "30130-010" } },
        },
      }),
    "PUT /Api/v3/contatos/78": () => new Response(null, { status: 204 }),
    "POST /Api/v3/contatos": () => json(201, { data: { id: 78 } }),
    "GET /Api/v3/pedidos/vendas": () =>
      json(200, { data: options.draftUnitPrice === undefined ? [] : [{ id: 500 }] }),
    "GET /Api/v3/produtos": () =>
      json(200, {
        data: [{ id: 10, nome: "Chinelo", codigo: options.sku, formato: "S", situacao: "A" }],
      }),
    "POST /Api/v3/pedidos/vendas": () => json(201, { data: { id: 500 } }),
    "GET /Api/v3/pedidos/vendas/500": () =>
      json(200, { data: { id: 500, notaFiscal: { id: generated ? 900 : 0 } } }),
    "POST /Api/v3/pedidos/vendas/500/gerar-nfe": () => {
      const answerLost = options.loseFirstGeneratedNote === true && !generated;
      generated = true;
      return answerLost
        ? json(504, { error: { type: "SERVER_ERROR", message: "timeout" } })
        : json(201, { data: { idNotaFiscal: 900 } });
    },
    "GET /Api/v3/nfe/900": () => json(200, { data: noteAnswer() }),
    "GET /Api/v3/nfe": () =>
      json(200, {
        data:
          options.issuedByHand === undefined ? [] : [{ id: 777, situacao: options.issuedByHand }],
      }),
    "GET /Api/v3/nfe/777": () =>
      json(200, {
        data: {
          situacao: options.issuedByHand,
          numero: "55",
          serie: 1,
          chaveAcesso: ACCESS_KEY,
          linkDanfe: DANFE_URL,
          contato: {
            numeroDocumento: options.issuedByHandDocument,
            nome: options.issuedByHandName,
          },
          itens: [{ codigo: options.sku, cfop: "6108" }],
        },
      }),
    "POST /Api/v3/nfe/900/enviar": () => {
      sent = true;
      return json(200, { data: { xml: "<nfe/>" } });
    },
  };
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = requestUrl(input);
    const route = `${init?.method ?? "GET"} ${url.pathname}`;
    const failure = failures.get(route);
    if (failure !== undefined) {
      failures.delete(route);
      return failure;
    }
    const sinceAnswer = notesSinceAnswer(url, options.notesSince ?? []);
    if (sinceAnswer !== undefined) {
      return sinceAnswer;
    }
    if (route === "GET /Api/v3/contatos") {
      contactDocument = url.searchParams.get("numeroDocumento") ?? undefined;
    }
    if (route === "POST /Api/v3/pedidos/vendas") {
      unitPrice = orderedUnitPrice(init?.body);
    }
    const answer = routes[route];
    if (answer === undefined) {
      throw new Error(`Unexpected Bling call: ${route}`);
    }
    return answer();
  });
}

function callsTo(fetchImplementation: ReturnType<typeof fakeBling>, route: string) {
  return fetchImplementation.mock.calls.filter(
    ([input, init]) => `${init?.method ?? "GET"} ${requestUrl(input).pathname}` === route,
  );
}

function sentBody(call: Parameters<typeof fetch> | undefined): unknown {
  const body = call?.[1]?.body;
  return typeof body === "string" ? JSON.parse(body) : null;
}

async function scenario(options?: Parameters<typeof createInvoiceScenario>[1]) {
  const created = await createInvoiceScenario(database, options);
  cleanups.push(created.cleanup);
  await upsertErpConnection(database, {
    supplierId: created.supplierId,
    provider: "bling",
    userId: null,
    tokens: {
      accessTokenEnc: cipher.encrypt("access"),
      refreshTokenEnc: cipher.encrypt("refresh"),
      expiresAt: new Date(Date.now() + 6 * 3600_000),
    },
  });
  return created;
}

function processor(
  fetchImplementation: typeof fetch,
  options: { billing?: BuyerBilling | null; now?: () => Date; runDatabase?: typeof database } = {},
) {
  const runDatabase = options.runDatabase ?? database;
  return createErpInvoiceProcessor({
    database: runDatabase,
    refreshLockDatabase: runDatabase,
    cipher,
    blingCredentials: credentials,
    limiter: createBlingRateLimiter({ sleep: async () => {} }),
    fetchImplementation,
    readBuyerBilling: async () => (options.billing === undefined ? PERSON : options.billing),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

async function invoiceOf(shipmentId: string) {
  const [row] = await database
    .select()
    .from(schema.shipmentInvoices)
    .where(eq(schema.shipmentInvoices.shipmentId, shipmentId));
  return row;
}

async function stopBefore(shipmentId: string, problem: string): Promise<void> {
  await queueNewShipmentInvoices(database);
  await database
    .update(schema.shipmentInvoices)
    .set({ status: "attention", problem })
    .where(eq(schema.shipmentInvoices.shipmentId, shipmentId));
}

/** A Shopee shop of a CPF seller: no buyer name, and the parcel's recipient masked. */
async function hideBuyerName(orderId: string, shipmentId: string): Promise<void> {
  await database
    .update(schema.orders)
    .set({ buyerName: null })
    .where(eq(schema.orders.id, orderId));
  const [parcel] = await database
    .select({ address: schema.orderShipments.address })
    .from(schema.orderShipments)
    .where(eq(schema.orderShipments.id, shipmentId));
  await database
    .update(schema.orderShipments)
    .set({
      address: { ...(parcel?.address ?? TEST_INVOICE_ADDRESS), recipient: "Comprador Shopee" },
    })
    .where(eq(schema.orderShipments.id, shipmentId));
}

/** What the change of 15/12/2026 left on a note stopped for the buyer's missing CPF. */
async function markIssuedByHandBefore(shipmentId: string): Promise<void> {
  await queueNewShipmentInvoices(database);
  await database
    .update(schema.shipmentInvoices)
    .set({ checkErpBeforeIssuing: true })
    .where(eq(schema.shipmentInvoices.shipmentId, shipmentId));
}

function minutesFromNow(minutes: number): () => Date {
  return () => new Date(Date.now() + minutes * 60_000);
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(async (cleanup) => cleanup()));
});

afterAll(async () => {
  await database.$client.end();
});

describe("erp invoice issue", () => {
  it("creates the sale order and the NF-e in Bling, sends it and stores the authorized note", async () => {
    const { shipmentId, sku, externalOrderId, resellerCpf } = await scenario();
    const bling = fakeBling({ sku });

    await processor(bling)();
    const sent = await invoiceOf(shipmentId);
    await processor(bling, { now: minutesFromNow(3) })();

    expect(sent?.status).toBe("sent");
    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "authorized",
      number: "1234",
      series: "1",
      accessKey: ACCESS_KEY,
      danfeUrl: DANFE_URL,
      problem: null,
    });
    const [orderCall] = callsTo(bling, "POST /Api/v3/pedidos/vendas");
    expect(sentBody(orderCall)).toMatchObject({
      numeroLoja: externalOrderId,
      contato: { id: 78, nome: "Revenda Teste" },
      itens: [{ codigo: sku, produto: { id: 10 }, quantidade: 2, valor: 20, unidade: "PAR" }],
      observacoes: expect.stringContaining(
        "Entregar para: Maria Silva, Rua das Flores, 10, Apto 2, Centro, São Paulo/SP, CEP 01001-000.",
      ),
    });
    const [contactCall] = callsTo(bling, "POST /Api/v3/contatos");
    expect(sentBody(contactCall)).toMatchObject({
      nome: "Revenda Teste",
      tipo: "F",
      numeroDocumento: resellerCpf,
      indicadorIe: 9,
      endereco: { geral: { endereco: "Avenida Afonso Pena", uf: "MG", cep: "30130010" } },
    });
  });

  it("holds a draft left in Bling at the marketplace price, and issues at the supplier's once redone", async () => {
    const { shipmentId, supplierId, sku } = await scenario();
    const oldDraft = fakeBling({ sku, draftUnitPrice: 49.9 });

    await processor(oldDraft)();
    const held = await invoiceOf(shipmentId);
    await retrySupplierShipmentInvoice(database, { supplierId, shipmentId });
    const draftDeleted = fakeBling({ sku });
    await processor(draftDeleted)();

    expect(held?.status).toBe("attention");
    expect(held?.problem).toMatch(/R\$\s99,80 no produto .* mas você cobra R\$\s40,00/);
    expect(callsTo(oldDraft, "POST /Api/v3/nfe/900/enviar")).toHaveLength(0);
    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
    const [orderCall] = callsTo(draftDeleted, "POST /Api/v3/pedidos/vendas");
    expect(sentBody(orderCall)).toMatchObject({ itens: [{ codigo: sku, valor: 20 }] });
  });

  it("sends a note at the supplier's price when freight or taxes raise its total", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, noteTotal: 58.5 });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
  });

  it.each([0, -100])(
    "stops before calling Bling when the supplier's price is %i cents",
    async (unitCostCents) => {
      const { shipmentId, orderId, sku } = await scenario();
      await database
        .update(schema.orderItems)
        .set({ unitCostCents })
        .where(eq(schema.orderItems.orderId, orderId));
      const bling = fakeBling({ sku });

      await processor(bling)();

      const invoice = await invoiceOf(shipmentId);
      expect(invoice?.status).toBe("attention");
      expect(invoice?.problem).toContain("a nota sairia sem valor");
      expect(bling).not.toHaveBeenCalled();
    },
  );

  it("makes the note out to the reseller when the sales channel hides the buyer's CPF", async () => {
    const { shipmentId, sku, resellerCpf } = await scenario({ marketplace: "shopee" });
    const bling = fakeBling({ sku });

    await processor(bling, { billing: null })();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
    const [contactCall] = callsTo(bling, "POST /Api/v3/contatos");
    expect(sentBody(contactCall)).toMatchObject({ numeroDocumento: resellerCpf });
  });

  it("waits, in the supplier's words, while the reseller has not registered its CPF", async () => {
    const { shipmentId, sku, tenantId } = await scenario();
    await database
      .update(schema.tenantProfile)
      .set({ cpf: null })
      .where(eq(schema.tenantProfile.tenantId, tenantId));
    const bling = fakeBling({ sku });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: RESELLER_REGISTRATION_MISSING_PROBLEM,
    });
    expect(bling).not.toHaveBeenCalled();
  });

  it("sends the waiting note on its own once the reseller registers its CPF", async () => {
    const { shipmentId, sku, tenantId, resellerCpf } = await scenario();
    const setCpf = async (cpf: string | null) =>
      database
        .update(schema.tenantProfile)
        .set({ cpf })
        .where(eq(schema.tenantProfile.tenantId, tenantId));
    const bling = fakeBling({ sku });
    await setCpf(null);
    await processor(bling)();
    const waiting = await invoiceOf(shipmentId);

    await setCpf(resellerCpf);
    await processor(bling)();

    expect(waiting?.status).toBe("attention");
    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
  });

  it("keeps waiting, without going back each run, while the reseller name is only blank space", async () => {
    const { shipmentId, sku, tenantId } = await scenario();
    await database
      .update(schema.tenantProfile)
      .set({ fullName: "\u00a0\t" })
      .where(eq(schema.tenantProfile.tenantId, tenantId));
    await processor(fakeBling({ sku }))();

    await requeueNotesAwaitingReseller(database);

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: RESELLER_REGISTRATION_MISSING_PROBLEM,
    });
  });

  it("sends again on its own, to the reseller, an old note whose stop said to issue it by hand", async () => {
    const { shipmentId, sku, resellerCpf } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({ sku });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
    expect(callsTo(bling, "GET /Api/v3/nfe")).toHaveLength(2);
    const [contactCall] = callsTo(bling, "POST /Api/v3/contatos");
    expect(sentBody(contactCall)).toMatchObject({ numeroDocumento: resellerCpf });
  });

  it("sends again on its own an old note stopped for an unreadable buyer CPF", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_UNREADABLE_PROBLEM);
    const bling = fakeBling({ sku });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", problem: null });
    expect(callsTo(bling, "GET /Api/v3/nfe")).toHaveLength(2);
  });

  it("takes over an old note issued by hand in the buyer's name, found without the order number", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        { id: 778, situacao: 5, nome: "MARIA  SÍLVA", itens: [{ codigo: sku, quantidade: 2 }] },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "authorized", erpInvoiceId: 778 });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("takes over that note by its total when the products were typed without their code", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        {
          id: 778,
          situacao: 5,
          nome: "Maria Silva",
          valorNota: 99.8,
          itens: [{ codigo: "chinelo", quantidade: 2 }],
        },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "authorized", erpInvoiceId: 778 });
  });

  it("issues the note when a note with the same products names someone else", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        { id: 778, situacao: 5, nome: "João Souza", itens: [{ codigo: sku, quantidade: 2 }] },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
  });

  it("waits for the supplier instead of issuing when the buyer's name was hidden and a note to another name matches", async () => {
    const { shipmentId, orderId, sku } = await scenario({ marketplace: "shopee" });
    await hideBuyerName(orderId, shipmentId);
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        {
          id: 778,
          situacao: 5,
          nome: "Maria Silva",
          valorNota: 99.8,
          itens: [{ codigo: sku, quantidade: 2 }],
        },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: ERP_NOTE_UNCONFIRMED_PROBLEM,
      erpInvoiceId: null,
    });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("issues to the reseller when the buyer's name was hidden and no note matches", async () => {
    const { shipmentId, orderId, sku } = await scenario({ marketplace: "shopee" });
    await hideBuyerName(orderId, shipmentId);
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        { id: 778, situacao: 5, nome: "João Souza", itens: [{ codigo: "outro", quantidade: 1 }] },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
  });

  it("waits for the supplier when its Bling holds an unsent note of the old order", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        { id: 778, situacao: 1, nome: "Maria Silva", itens: [{ codigo: sku, quantidade: 2 }] },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: UNSENT_NOTE_IN_ERP_PROBLEM,
      erpInvoiceId: null,
    });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("issues the old note when the one found in Bling was cancelled", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const bling = fakeBling({
      sku,
      notesSince: [
        { id: 778, situacao: 2, nome: "Maria Silva", itens: [{ codigo: sku, quantidade: 2 }] },
      ],
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
  });

  it("waits for the supplier when its Bling has too many notes since the order to check", async () => {
    const { shipmentId, sku } = await scenario();
    await stopBefore(shipmentId, BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    const notesSince = Array.from({ length: 5 * BLING_PAGE }, (_, index) => ({
      id: 10_000 + index,
      situacao: 5,
      nome: `Cliente ${index}`,
    }));
    const bling = fakeBling({ sku, notesSince });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: ERP_NOTE_UNCONFIRMED_PROBLEM,
    });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("takes over an old note issued by hand in the buyer's name, found by the order number", async () => {
    const { shipmentId, sku } = await scenario();
    await markIssuedByHandBefore(shipmentId);
    const bling = fakeBling({
      sku,
      issuedByHand: 5,
      issuedByHandDocument: PERSON.document,
      issuedByHandName: "Maria Silva",
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "authorized", erpInvoiceId: 777 });
  });

  it("takes over the note the supplier issued by hand for an order stopped before", async () => {
    const { shipmentId, sku, resellerCpf } = await scenario();
    await markIssuedByHandBefore(shipmentId);
    const bling = fakeBling({ sku, issuedByHand: 5, issuedByHandDocument: resellerCpf });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "authorized",
      erpInvoiceId: 777,
      number: "55",
    });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("holds a legacy draft when Bling names the buyer instead of the reseller", async () => {
    const { shipmentId, sku } = await scenario();
    await queueNewShipmentInvoices(database);
    await database
      .update(schema.shipmentInvoices)
      .set({ erpInvoiceId: 900 })
      .where(eq(schema.shipmentInvoices.shipmentId, shipmentId));
    const bling = fakeBling({ sku, existingRecipientDocument: PERSON.document });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "attention",
      problem: DRAFT_FOR_SOMEONE_ELSE_PROBLEM,
    });
    expect(callsTo(bling, "POST /Api/v3/nfe/900/enviar")).toHaveLength(0);
  });

  it("issues its own note when the order only has a draft in Bling, made before", async () => {
    const { shipmentId, sku } = await scenario();
    await markIssuedByHandBefore(shipmentId);
    const bling = fakeBling({ sku, issuedByHand: 1, issuedByHandDocument: PERSON.document });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
  });

  it("holds a prior manual note for review when Bling names the buyer", async () => {
    const { shipmentId, sku } = await scenario();
    await markIssuedByHandBefore(shipmentId);
    const bling = fakeBling({ sku, issuedByHand: 5, issuedByHandDocument: PERSON.document });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "attention", erpInvoiceId: null });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(0);
  });

  it("issues the note when the one issued by hand was cancelled", async () => {
    const { shipmentId, sku } = await scenario();
    await markIssuedByHandBefore(shipmentId);
    const bling = fakeBling({ sku, issuedByHand: 2 });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
  });

  it("does not look for notes issued by hand on a new note", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, issuedByHand: 5 });

    await processor(bling)();

    expect((await invoiceOf(shipmentId))?.status).toBe("sent");
    expect(callsTo(bling, "GET /Api/v3/nfe")).toHaveLength(0);
  });

  it("leaves a note to the run already working on it, even after its lease ran out", async () => {
    const { sku } = await scenario();
    const bling = fakeBling({ sku });
    // The other run is another worker process, with its own connections: sharing this run's two
    // would leave it waiting for one while this run holds the note's lock.
    const otherWorker = createWorkerTestEnvironment().database;
    cleanups.push(async () => otherWorker.$client.end());
    let otherRunDone = false;
    const interrupted = vi.fn<typeof fetch>(async (input, init) => {
      if (!otherRunDone) {
        otherRunDone = true;
        await processor(bling, { now: minutesFromNow(11), runDatabase: otherWorker })();
      }
      return bling(input, init);
    });

    await processor(interrupted)();

    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas")).toHaveLength(1);
  });

  it("holds the note back when Bling's rules put another CFOP than the settings ask", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, cfop: "6102" });

    await processor(bling)();

    const invoice = await invoiceOf(shipmentId);
    expect(invoice?.status).toBe("attention");
    expect(invoice?.problem).toContain("5102");
    expect(callsTo(bling, "POST /Api/v3/nfe/900/enviar")).toHaveLength(0);
  });

  it("goes on from the saved contact after Bling fails for a moment", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({
      sku,
      failOnce: {
        "POST /Api/v3/pedidos/vendas": json(503, { error: { type: "SERVER_ERROR", message: "x" } }),
      },
    });

    await processor(bling)();
    const waiting = await invoiceOf(shipmentId);
    await processor(bling, { now: minutesFromNow(3) })();

    expect(waiting).toMatchObject({ status: "queued", attempts: 1, erpContactId: 78 });
    expect((await invoiceOf(shipmentId))?.status).toBe("sent");
    expect(callsTo(bling, "POST /Api/v3/contatos")).toHaveLength(1);
  });

  it("reuses the note Bling already made when the answer to gerar-nfe was lost", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, loseFirstGeneratedNote: true });

    await processor(bling)();
    const waiting = await invoiceOf(shipmentId);
    await processor(bling, { now: minutesFromNow(3) })();

    expect(waiting).toMatchObject({ status: "queued", erpOrderId: 500, erpInvoiceId: null });
    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpInvoiceId: 900 });
    expect(callsTo(bling, "POST /Api/v3/pedidos/vendas/500/gerar-nfe")).toHaveLength(1);
  });

  it("puts the reseller's registration address on a contact Bling already has", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({
      sku,
      knownContactAddress: { endereco: "Rua Antiga", numero: "1", cep: "30130-010", uf: "MG" },
    });

    await processor(bling)();

    expect(await invoiceOf(shipmentId)).toMatchObject({ status: "sent", erpContactId: 78 });
    expect(callsTo(bling, "POST /Api/v3/contatos")).toHaveLength(0);
    const [update] = callsTo(bling, "PUT /Api/v3/contatos/78");
    expect(sentBody(update)).toMatchObject({
      telefone: "11 3333-4444",
      endereco: {
        geral: { endereco: "Avenida Afonso Pena", numero: "1000", cep: "30130010", uf: "MG" },
        cobranca: { cep: "30130-010" },
      },
    });
  });

  it("dates the sale order by Brazil's calendar for a sale late in the evening", async () => {
    const { shipmentId, sku } = await scenario();
    const [parcel] = await database
      .select({ orderId: schema.orderShipments.orderId })
      .from(schema.orderShipments)
      .where(eq(schema.orderShipments.id, shipmentId));
    await database
      .update(schema.orders)
      .set({ orderedAt: new Date("2026-03-10T01:30:00Z") })
      .where(eq(schema.orders.id, parcel?.orderId ?? ""));
    const bling = fakeBling({ sku });

    await processor(bling, { now: () => new Date("2099-03-11T02:00:00Z") })();

    const [orderCall] = callsTo(bling, "POST /Api/v3/pedidos/vendas");
    expect(sentBody(orderCall)).toMatchObject({
      data: "2026-03-09",
      dataSaida: "2099-03-10",
      dataPrevista: "2099-03-10",
    });
  });

  it("stops asking SEFAZ after a bounded number of checks with the reason", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, sefazSilent: true });

    await processor(bling)();
    for (let run = 1; run <= MAX_INVOICE_ATTEMPTS + 2; run++) {
      await processor(bling, { now: minutesFromNow(70 * run) })();
    }

    const invoice = await invoiceOf(shipmentId);
    expect(invoice?.status).toBe("attention");
    expect(invoice?.problem).toContain("A SEFAZ não respondeu");
    expect(callsTo(bling, "GET /Api/v3/nfe/900")).toHaveLength(1 + MAX_INVOICE_ATTEMPTS);
  });

  it("stops with Bling's own reason when it refuses the sale order", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({
      sku,
      failOnce: {
        "POST /Api/v3/pedidos/vendas": json(400, {
          error: {
            type: "VALIDATION_ERROR",
            message: "Não foi possível salvar",
            fields: [{ code: 1, msg: "A natureza de operação não foi encontrada" }],
          },
        }),
      },
    });

    await processor(bling)();

    expect((await invoiceOf(shipmentId))?.problem).toBe(
      "O Bling recusou a nota: A natureza de operação não foi encontrada",
    );
  });

  it("stops a queued note without calling Bling when the order was cancelled meanwhile", async () => {
    const { shipmentId, sku } = await scenario();
    await queueNewShipmentInvoices(database);
    const [parcel] = await database
      .select({ orderId: schema.orderShipments.orderId })
      .from(schema.orderShipments)
      .where(eq(schema.orderShipments.id, shipmentId));
    await database
      .update(schema.orders)
      .set({ status: "cancelled" })
      .where(eq(schema.orders.id, parcel?.orderId ?? ""));
    const bling = fakeBling({ sku });

    await processor(bling)();

    const invoice = await invoiceOf(shipmentId);
    expect(invoice?.status).toBe("attention");
    expect(invoice?.problem).toContain("cancelado");
    expect(bling).not.toHaveBeenCalled();
  });

  it("tells support, in the supplier's words, when a note stops for Bling's refusal", async () => {
    const { sku } = await scenario();
    const bling = fakeBling({
      sku,
      failOnce: {
        "POST /Api/v3/pedidos/vendas": json(400, {
          error: {
            type: "VALIDATION_ERROR",
            message: "Não foi possível salvar",
            fields: [{ code: 1, msg: "A natureza de operação não foi encontrada" }],
          },
        }),
      },
    });

    const problems = await problemsLoggedBy(processor(bling));

    expect(problems).toContainEqual(
      expect.objectContaining({
        event: "erp.invoice_needs_attention",
        area: "invoices",
        message: "O Bling recusou a nota: A natureza de operação não foi encontrada",
      }),
    );
  });

  it("does not tell support about a note stopped because the order was cancelled", async () => {
    const { shipmentId, sku } = await scenario();
    await queueNewShipmentInvoices(database);
    const [parcel] = await database
      .select({ orderId: schema.orderShipments.orderId })
      .from(schema.orderShipments)
      .where(eq(schema.orderShipments.id, shipmentId));
    await database
      .update(schema.orders)
      .set({ status: "cancelled" })
      .where(eq(schema.orders.id, parcel?.orderId ?? ""));

    const problems = await problemsLoggedBy(processor(fakeBling({ sku })));

    expect(problems.map(({ event }) => event)).not.toContain("erp.invoice_needs_attention");
  });

  it("stops before calling Bling when a product has no NCM", async () => {
    const { shipmentId, sku } = await scenario({ productFiscal: { origin: 0, unit: "PAR" } });
    const bling = fakeBling({ sku });

    await processor(bling)();

    expect((await invoiceOf(shipmentId))?.problem).toContain(`Falta o NCM do produto ${sku}`);
    expect(bling).not.toHaveBeenCalled();
  });

  it("stops before making anything in a Bling of another company", async () => {
    const { shipmentId, sku } = await scenario();
    const bling = fakeBling({ sku, companyCnpj: "45.723.174/0001-10" });

    await processor(bling)();

    const invoice = await invoiceOf(shipmentId);
    expect(invoice?.problem).toBe(
      "O Bling conectado é de outra empresa, CNPJ 45.723.174/0001-10, e as notas precisam sair pela sua empresa, CNPJ 11.222.333/0001-81. Em Painel do fornecedor › Importar produtos, conecte o Bling da sua empresa e peça para tentar de novo.",
    );
    expect(bling.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET"]);
  });

  it("uses the consumer CFOP for a reseller in another state, whatever the buyer is", async () => {
    const { shipmentId, sku, tenantId } = await scenario();
    await database
      .update(schema.tenantProfile)
      .set({
        billingAddress: {
          cep: "01310100",
          street: "Avenida Paulista",
          number: "900",
          complement: "",
          neighborhood: "Bela Vista",
          city: "São Paulo",
          state: "SP",
        },
      })
      .where(eq(schema.tenantProfile.tenantId, tenantId));
    const company: BuyerBilling = {
      documentType: "CNPJ",
      document: "45723174000110",
      name: "Loja Exemplo Ltda",
      stateRegistration: "30703088534",
    };

    await processor(fakeBling({ sku, cfop: "6108" }), { billing: company })();

    expect((await invoiceOf(shipmentId))?.status).toBe("sent");
  });
});
