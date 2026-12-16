import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  member,
  notificationDeliveries,
  organization,
  orderShipments,
  shipmentInvoices,
  suppliers,
} from "../schema/index.ts";
import { createTestDatabase, createTestUsers } from "../testing/fixtures.ts";
import { createInvoiceScenario } from "../testing/shipment-invoice-fixtures.ts";
import { invoiceStoppedEvents } from "./notification-invoice-events.ts";
import {
  claimHandIssuedErpInvoice,
  isErpInvoiceTakenByAnotherNote,
} from "./shipment-invoice-reseller.ts";
import { invoiceIssuedEvents } from "./notification-order-news-events.ts";
import {
  findErpConnection,
  recordErpRefreshFailure,
  upsertErpConnection,
} from "./erp-connections.ts";
import {
  claimDueShipmentInvoices,
  findShipmentInvoiceFiles,
  findSupplierShipmentInvoice,
  loadShipmentInvoiceWork,
  markShipmentInvoiceAttention,
  markShipmentInvoiceAuthorized,
  queueNewShipmentInvoices,
  resellerShipmentInvoices,
  retrySupplierShipmentInvoice,
  ERP_NOTE_UNCONFIRMED_PROBLEM,
  setErpInvoicing,
  whileHoldingShipmentInvoice,
} from "./shipment-invoices.ts";

const database = createTestDatabase();
const cleanups: (() => Promise<void>)[] = [];

async function scenario(options?: Parameters<typeof createInvoiceScenario>[1]) {
  const created = await createInvoiceScenario(database, options);
  cleanups.push(created.cleanup);
  return created;
}

async function invoiceOf(shipmentId: string) {
  const [row] = await database
    .select()
    .from(shipmentInvoices)
    .where(eq(shipmentInvoices.shipmentId, shipmentId));
  return row;
}

const TOKENS = {
  accessTokenEnc: "enc-access-2",
  refreshTokenEnc: "enc-refresh-2",
  expiresAt: new Date(Date.now() + 3_600_000),
};

/** Bling refuses the refresh token, then the supplier links the account again. */
async function expireAndReconnect(supplierId: string): Promise<void> {
  const connection = await findErpConnection(database, { supplierId, provider: "bling" });
  if (connection === null || connection.refreshTokenEnc === null) {
    throw new Error("connection not created");
  }
  await recordErpRefreshFailure(database, {
    connectionId: connection.id,
    refreshTokenEnc: connection.refreshTokenEnc,
    lastError: "refresh refused",
    expired: true,
  });
  await upsertErpConnection(database, {
    supplierId,
    provider: "bling",
    userId: null,
    tokens: TOKENS,
  });
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(async (cleanup) => cleanup()));
});

describe("queueNewShipmentInvoices", () => {
  it("opens one invoice for a parcel of a supplier whose ERP issues notes", async () => {
    const { shipmentId } = await scenario();

    await queueNewShipmentInvoices(database);
    await queueNewShipmentInvoices(database);

    const rows = await database
      .select()
      .from(shipmentInvoices)
      .where(eq(shipmentInvoices.shipmentId, shipmentId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("queued");
  });

  it("leaves out parcels of a supplier who did not turn emission on", async () => {
    const { shipmentId } = await scenario({ invoiceEnabledAt: null });

    await queueNewShipmentInvoices(database);

    expect(await invoiceOf(shipmentId)).toBeUndefined();
  });

  it("leaves out parcels created before emission was turned on", async () => {
    const { shipmentId } = await scenario({ invoiceEnabledAt: new Date(Date.now() + 60_000) });

    await queueNewShipmentInvoices(database);

    expect(await invoiceOf(shipmentId)).toBeUndefined();
  });

  it("leaves out parcels created while the ERP account was expired", async () => {
    const { shipmentId, supplierId } = await scenario();
    await expireAndReconnect(supplierId);

    await queueNewShipmentInvoices(database);

    expect(await invoiceOf(shipmentId)).toBeUndefined();
  });

  it("keeps queuing earlier parcels when a connected account is authorized again", async () => {
    const { shipmentId, supplierId } = await scenario();
    await upsertErpConnection(database, {
      supplierId,
      provider: "bling",
      userId: null,
      tokens: TOKENS,
    });

    await queueNewShipmentInvoices(database);

    expect((await invoiceOf(shipmentId))?.status).toBe("queued");
  });

  it("leaves out a cancelled parcel", async () => {
    const { shipmentId } = await scenario();
    await database
      .update(orderShipments)
      .set({ status: "cancelled" })
      .where(eq(orderShipments.id, shipmentId));

    await queueNewShipmentInvoices(database);

    expect(await invoiceOf(shipmentId)).toBeUndefined();
  });
});

/** A queued note of a new supplier that follows this Bling note. */
async function noteFollowing(erpInvoiceId: number) {
  const { shipmentId, supplierId } = await scenario();
  await queueNewShipmentInvoices(database);
  await database
    .update(shipmentInvoices)
    .set({ erpInvoiceId })
    .where(eq(shipmentInvoices.shipmentId, shipmentId));
  const invoice = await invoiceOf(shipmentId);
  return { supplierId, invoiceId: invoice?.id ?? "" };
}

describe("claimHandIssuedErpInvoice", () => {
  it("assigns one Bling invoice to one parcel when two distinct parcels claim it together", async () => {
    const second = await scenario();
    const first = await scenario();
    await database
      .update(orderShipments)
      .set({ supplierId: first.supplierId })
      .where(eq(orderShipments.id, second.shipmentId));
    await queueNewShipmentInvoices(database);
    const firstNote = await invoiceOf(first.shipmentId);
    const secondNote = await invoiceOf(second.shipmentId);
    if (firstNote === undefined || secondNote === undefined) {
      throw new Error("Test invoice not queued");
    }

    const checkAt = new Date();
    const claims = await Promise.all(
      [firstNote, secondNote].map((note) =>
        claimHandIssuedErpInvoice(database, {
          supplierId: first.supplierId,
          invoiceId: note.id,
          erpInvoiceId: 778,
          checkAt,
        }),
      ),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    const firstSaved = await invoiceOf(first.shipmentId);
    const secondSaved = await invoiceOf(second.shipmentId);
    expect([firstSaved, secondSaved]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ erpInvoiceId: 778, status: "sent", nextAttemptAt: checkAt }),
        expect.objectContaining({ erpInvoiceId: null, status: "queued" }),
      ]),
    );
  });
});

describe("isErpInvoiceTakenByAnotherNote", () => {
  it("says another note of the supplier already follows the Bling note", async () => {
    const { supplierId } = await noteFollowing(778);

    const taken = await isErpInvoiceTakenByAnotherNote(database, {
      supplierId,
      erpInvoiceId: 778,
      exceptInvoiceId: randomUUID(),
    });

    expect(taken).toBe(true);
  });

  it("does not count the note asking", async () => {
    const { supplierId, invoiceId } = await noteFollowing(778);

    const taken = await isErpInvoiceTakenByAnotherNote(database, {
      supplierId,
      erpInvoiceId: 778,
      exceptInvoiceId: invoiceId,
    });

    expect(taken).toBe(false);
  });

  it("does not count another supplier's note with the same Bling id", async () => {
    await noteFollowing(778);
    const { supplierId } = await scenario();

    const taken = await isErpInvoiceTakenByAnotherNote(database, {
      supplierId,
      erpInvoiceId: 778,
      exceptInvoiceId: randomUUID(),
    });

    expect(taken).toBe(false);
  });
});

describe("setErpInvoicing", () => {
  it("keeps the first date when emission is turned on twice", async () => {
    const first = new Date(Date.now() - 3_600_000);
    const { supplierId, shipmentId } = await scenario({ invoiceEnabledAt: first });

    await setErpInvoicing(database, { supplierId, enabled: true, now: new Date() });
    await queueNewShipmentInvoices(database);

    expect(await invoiceOf(shipmentId)).toBeDefined();
  });
});

describe("claimDueShipmentInvoices", () => {
  it("leases a due invoice so the next claim skips it", async () => {
    const { shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    const now = new Date();

    const first = await claimDueShipmentInvoices(database, {
      now,
      limit: 100,
      leaseMilliseconds: 600_000,
    });
    const second = await claimDueShipmentInvoices(database, {
      now,
      limit: 100,
      leaseMilliseconds: 600_000,
    });

    expect(first).toContain(invoice?.id);
    expect(second).not.toContain(invoice?.id);
  });
});

describe("whileHoldingShipmentInvoice", () => {
  it("does not run the work for a note another run stopped after it was claimed", async () => {
    const { shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    if (invoice === undefined) {
      throw new Error("invoice not queued");
    }
    await markShipmentInvoiceAttention(database, {
      invoiceId: invoice.id,
      problem: "Pedido cancelado",
    });
    let ran = false;

    const held = await whileHoldingShipmentInvoice(database, invoice.id, async () => {
      ran = true;
    });

    expect(held).toBe(false);
    expect(ran).toBe(false);
  });

  it("runs the work for a note still waiting for its next step", async () => {
    const { shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    if (invoice === undefined) {
      throw new Error("invoice not queued");
    }
    let ran = false;

    const held = await whileHoldingShipmentInvoice(database, invoice.id, async () => {
      ran = true;
    });

    expect(held).toBe(true);
    expect(ran).toBe(true);
  });
});

describe("loadShipmentInvoiceWork", () => {
  it("brings the parcel's lines with their prices and the product's fiscal data", async () => {
    const { shipmentId, sku } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);

    const work = await loadShipmentInvoiceWork(database, invoice?.id ?? "");

    expect(work?.supplierFiscal?.address.state).toBe("MG");
    expect(work?.lines).toEqual([
      expect.objectContaining({
        sku,
        quantity: 2,
        unitPriceCents: 4990,
        unitCostCents: 2000,
        fiscal: expect.objectContaining({ ncm: "64029990", unit: "PAR" }),
      }),
    ]);
  });
});

describe("retrySupplierShipmentInvoice", () => {
  it("sends a stopped note back to the queue", async () => {
    const { supplierId, shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    await markShipmentInvoiceAttention(database, {
      invoiceId: invoice?.id ?? "",
      problem: "Falta o NCM",
    });

    await retrySupplierShipmentInvoice(database, { supplierId, shipmentId });

    const found = await findSupplierShipmentInvoice(database, { supplierId, shipmentId });
    expect(found).toMatchObject({ status: "queued", problem: null });
  });

  it("forgets the Bling draft of a direct note, so the job finds the parcel's note again", async () => {
    const { supplierId, shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    await database
      .update(shipmentInvoices)
      .set({ erpContactId: 11, erpOrderId: 22, erpInvoiceId: 33 })
      .where(eq(shipmentInvoices.id, invoice?.id ?? ""));
    await markShipmentInvoiceAttention(database, {
      invoiceId: invoice?.id ?? "",
      problem: "Rascunho no nome de outra pessoa",
    });

    await retrySupplierShipmentInvoice(database, { supplierId, shipmentId });

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "queued",
      erpContactId: null,
      erpOrderId: null,
      erpInvoiceId: null,
    });
  });

  it("issues without looking in Bling again once the supplier checked it by hand", async () => {
    const { supplierId, shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    await database
      .update(shipmentInvoices)
      .set({ checkErpBeforeIssuing: true })
      .where(eq(shipmentInvoices.id, invoice?.id ?? ""));
    await markShipmentInvoiceAttention(database, {
      invoiceId: invoice?.id ?? "",
      problem: ERP_NOTE_UNCONFIRMED_PROBLEM,
    });

    await retrySupplierShipmentInvoice(database, { supplierId, shipmentId });

    expect(await invoiceOf(shipmentId)).toMatchObject({
      status: "queued",
      checkErpBeforeIssuing: false,
    });
  });

  it("keeps looking in Bling after a retry for another problem", async () => {
    const { supplierId, shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);
    const invoice = await invoiceOf(shipmentId);
    await database
      .update(shipmentInvoices)
      .set({ checkErpBeforeIssuing: true })
      .where(eq(shipmentInvoices.id, invoice?.id ?? ""));
    await markShipmentInvoiceAttention(database, {
      invoiceId: invoice?.id ?? "",
      problem: "Você tem no Bling uma nota deste pedido que não foi enviada.",
    });

    await retrySupplierShipmentInvoice(database, { supplierId, shipmentId });

    expect(await invoiceOf(shipmentId)).toMatchObject({ checkErpBeforeIssuing: true });
  });

  it("refuses a note that is not stopped", async () => {
    const { supplierId, shipmentId } = await scenario();
    await queueNewShipmentInvoices(database);

    const retry = retrySupplierShipmentInvoice(database, { supplierId, shipmentId });

    await expect(retry).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not show another supplier's note", async () => {
    const { shipmentId } = await scenario();
    const other = await scenario();
    await queueNewShipmentInvoices(database);

    const found = await findSupplierShipmentInvoice(database, {
      supplierId: other.supplierId,
      shipmentId,
    });

    expect(found).toBeNull();
  });
});

const AUTHORIZED_ACCESS_KEY = "31261111222333000181550010000012341000012345";

async function authorizedScenario() {
  const created = await scenario();
  await queueNewShipmentInvoices(database);
  const invoice = await invoiceOf(created.shipmentId);
  if (invoice === undefined) {
    throw new Error("invoice not queued");
  }
  return { ...created, invoiceId: invoice.id };
}

async function addMember(tenantId: string): Promise<string> {
  const users = await createTestUsers(database, 1);
  cleanups.push(users.cleanup);
  const [userId] = users.ids;
  if (userId === undefined) {
    throw new Error("user not created");
  }
  await database
    .insert(member)
    .values({ id: randomUUID(), organizationId: tenantId, userId, createdAt: new Date() });
  return userId;
}

function authorize(invoiceId: string) {
  return markShipmentInvoiceAuthorized(database, {
    invoiceId,
    number: "1234",
    series: "1",
    accessKey: AUTHORIZED_ACCESS_KEY,
    danfeUrl: null,
    authorizedAt: new Date(),
  });
}

describe("authorized notes for the reseller", () => {
  it("no longer e-mails the reseller: the note shows once in the bell, opening the order", async () => {
    const created = await authorizedScenario();
    await addMember(created.tenantId);

    await authorize(created.invoiceId);
    await authorize(created.invoiceId);

    const deliveries = await database
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.tenantId, created.tenantId));
    const bell = await invoiceIssuedEvents(database, {
      tenantId: created.tenantId,
      since: new Date(Date.now() - 60_000),
      limit: 10,
    });
    expect(deliveries).toEqual([]);
    expect(bell).toEqual([
      expect.objectContaining({
        kind: "invoice_issued",
        invoiceId: created.invoiceId,
        invoiceNumber: "1234",
      }),
    ]);
  });

  it("keeps a note out of the bell before SEFAZ authorizes it", async () => {
    const created = await authorizedScenario();

    const bell = await invoiceIssuedEvents(database, {
      tenantId: created.tenantId,
      since: new Date(Date.now() - 60_000),
      limit: 10,
    });

    expect(bell).toEqual([]);
  });

  it("lists a parcel's note from its first step, and its number once SEFAZ authorized it", async () => {
    const created = await authorizedScenario();

    const before = await resellerShipmentInvoices(database, [created.shipmentId]);
    await authorize(created.invoiceId);
    const after = await resellerShipmentInvoices(database, [created.shipmentId]);

    expect(before.get(created.shipmentId)).toMatchObject({
      status: "queued",
      number: null,
      accessKey: null,
    });
    expect(after.get(created.shipmentId)).toMatchObject({
      status: "authorized",
      number: "1234",
      accessKey: AUTHORIZED_ACCESS_KEY,
    });
  });

  it("never gives the reseller the reason a note stopped", async () => {
    const created = await authorizedScenario();
    await markShipmentInvoiceAttention(database, {
      invoiceId: created.invoiceId,
      problem: "Falta o NCM",
    });

    const found = await resellerShipmentInvoices(database, [created.shipmentId]);

    expect(found.get(created.shipmentId)).toMatchObject({ status: "attention" });
    expect(found.get(created.shipmentId)).not.toHaveProperty("problem");
  });

  it("gives the note's files with who may download them, only when authorized", async () => {
    const created = await authorizedScenario();

    const before = await findShipmentInvoiceFiles(database, created.shipmentId);
    await authorize(created.invoiceId);
    const after = await findShipmentInvoiceFiles(database, created.shipmentId);

    expect(before).toBeNull();
    expect(after).toEqual({
      shipmentId: created.shipmentId,
      orderId: created.orderId,
      tenantId: created.tenantId,
      supplierId: created.supplierId,
      number: "1234",
      accessKey: AUTHORIZED_ACCESS_KEY,
    });
  });
});

/** Gives the supplier its own workspace with one person in it, as a supplier account has. */
async function supplierWorkspace(supplierId: string): Promise<string> {
  const organizationId = randomUUID();
  await database.insert(organization).values({
    id: organizationId,
    name: "Fornecedor",
    slug: `nfe-supplier-${organizationId}`,
    createdAt: new Date(),
  });
  cleanups.push(async () => {
    await database.delete(organization).where(eq(organization.id, organizationId));
  });
  await database.update(suppliers).set({ organizationId }).where(eq(suppliers.id, supplierId));
  await addMember(organizationId);
  return organizationId;
}

async function attentionDeliveries(organizationId: string) {
  return database
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.tenantId, organizationId));
}

describe("stopped notes for the supplier", () => {
  it("no longer e-mails the supplier when a note stops, nor when it stops again", async () => {
    const created = await authorizedScenario();
    const organizationId = await supplierWorkspace(created.supplierId);
    const stop = () =>
      markShipmentInvoiceAttention(database, {
        invoiceId: created.invoiceId,
        problem: "Falta o NCM",
      });

    await stop();
    await retrySupplierShipmentInvoice(database, {
      supplierId: created.supplierId,
      shipmentId: created.shipmentId,
    });
    await stop();

    expect(await attentionDeliveries(organizationId)).toEqual([]);
  });

  it("tells no one when there is nothing for the supplier to fix", async () => {
    const created = await authorizedScenario();
    const organizationId = await supplierWorkspace(created.supplierId);

    await markShipmentInvoiceAttention(database, {
      invoiceId: created.invoiceId,
      problem: "O pedido foi cancelado",
      tellSupplier: false,
    });

    expect(await attentionDeliveries(organizationId)).toHaveLength(0);
    expect(await invoiceOf(created.shipmentId)).toMatchObject({ status: "attention" });
  });
});

describe("stopped notes in the supplier's bell", () => {
  it("lists a stopped note until it goes back to the queue", async () => {
    const created = await authorizedScenario();
    const organizationId = await supplierWorkspace(created.supplierId);
    await markShipmentInvoiceAttention(database, {
      invoiceId: created.invoiceId,
      problem: "Falta o NCM",
    });

    const stopped = await invoiceStoppedEvents(database, organizationId, 10);
    await retrySupplierShipmentInvoice(database, {
      supplierId: created.supplierId,
      shipmentId: created.shipmentId,
    });
    const afterRetry = await invoiceStoppedEvents(database, organizationId, 10);

    expect(stopped).toEqual([
      expect.objectContaining({ kind: "invoice_stopped", entityId: created.shipmentId }),
    ]);
    expect(afterRetry).toEqual([]);
  });
});
