import { schema } from "@sellbridge/database";
import {
  enqueueNotificationDeliveries,
  forwardOrder,
  saveOwnAsaasAccount,
  upsertStoreConnection,
} from "@sellbridge/database/repositories";
import {
  createTestSupplierProduct,
  testAddress,
  testStoreInput,
} from "@sellbridge/database/testing";
import { AppError } from "@sellbridge/shared/errors";
import type { OutgoingEmail } from "@sellbridge/shared/mailer";
import { NOTIFICATION_MAX_ATTEMPTS } from "@sellbridge/shared/notification-content";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestTenants, createWorkerTestEnvironment } from "../testing/fixtures.ts";
import { createNotificationDeliveryProcessor } from "./notification-delivery.ts";

const { database } = createWorkerTestEnvironment();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let tenantId = "";
const recipientId = `worker-notice-${crypto.randomUUID()}`;
const recipientEmail = `${recipientId}@sellbridge.test`;
const ONE_DAY_IN_MS = 24 * 60 * 60 * 1000;

const content = {
  subject: "Venda paga: Fone",
  preview: "R$ 25,00",
  heading: "Você vendeu um Fone",
  paragraphs: ["Organize o pagamento ao fornecedor."],
  actionLabel: "Ver pedido",
  actionPath: "/pedidos/abc",
  footnote: "Aviso de venda.",
};

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  tenantId = tenants.first;
  await database
    .insert(schema.user)
    .values({ id: recipientId, name: "Revendedor", email: recipientEmail });
});

afterAll(async () => {
  await tenants.cleanup();
  await database.delete(schema.user).where(eq(schema.user.id, recipientId));
  await database.$client.end();
});

/** Not in the notice catalog: the e-mail channel still carries it. */
const EMAILED_EVENT = "worker_test_notice";

async function queue(dedupeKey: string, channel: "email" | "push", event = EMAILED_EVENT) {
  await enqueueNotificationDeliveries(database, {
    tenantId,
    event,
    dedupeKey,
    content,
    recipients: [{ userId: recipientId, channels: [channel] }],
  });
}

async function rowOf(dedupeKey: string) {
  const [row] = await database
    .select()
    .from(schema.notificationDeliveries)
    .where(eq(schema.notificationDeliveries.dedupeKey, dedupeKey));
  return row;
}

/** A parcel that just left, with a supplier that can receive and was not paid. */
async function unpaidShippedParcel(
  ownerId: string,
  supplier: { supplierId: string; productId: string },
) {
  const store = await upsertStoreConnection(database, testStoreInput(ownerId, crypto.randomUUID()));
  await saveOwnAsaasAccount(database, {
    supplierId: supplier.supplierId,
    userId: recipientId,
    accessTokenEnc: "enc-key",
    walletId: `wallet-${supplier.supplierId}`,
  });
  const orderId = crypto.randomUUID();
  await database.insert(schema.orders).values({
    id: orderId,
    tenantId: ownerId,
    storeConnectionId: store.id,
    externalOrderId: crypto.randomUUID(),
    status: "paid",
    totalCents: 5000,
    orderedAt: new Date(),
  });
  await database.insert(schema.orderItems).values({
    tenantId: ownerId,
    orderId,
    supplierProductId: supplier.productId,
    title: "Camiseta",
    quantity: 1,
    unitPriceCents: 5000,
    unitCostCents: 2995,
  });
  await forwardOrder(database, ownerId, { orderId, address: testAddress, notes: "" });
  const [parcel] = await database
    .update(schema.orderShipments)
    .set({ status: "shipped" })
    .where(eq(schema.orderShipments.orderId, orderId))
    .returning();
  if (parcel === undefined) {
    throw new Error("Test parcel was not created");
  }
  await database
    .insert(schema.shipmentEvents)
    .values({ shipmentId: parcel.id, status: "shipped", actor: "Teste", createdAt: new Date() });
}

describe("notification-delivery processor", () => {
  it("sends the e-mail in the branded layout with a link inside the app", async () => {
    const sent: OutgoingEmail[] = [];
    await queue("processor:sent", "email");
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async (email) => {
        sent.push(email);
      },
      tenantId,
    });
    expect(await process()).toMatchObject({ sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(recipientEmail);
    expect(sent[0]?.subject).toBe("Venda paga: Fone");
    expect(sent[0]?.html).toContain("https://app.sellbridge.test/pedidos/abc");
    expect((await rowOf("processor:sent"))?.status).toBe("sent");
  });

  it("sends the files the e-mail carries as attachments", async () => {
    const sent: OutgoingEmail[] = [];
    await queue("processor:attachments", "email");
    const attachment = { filename: "nfe-1234.xml", content: new TextEncoder().encode("<nfe/>") };
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async (email) => {
        sent.push(email);
      },
      emailAttachments: async () => [attachment],
      tenantId,
    });

    await process();

    expect(sent[0]?.attachments).toEqual([attachment]);
  });

  it("holds an e-mail until tomorrow, without spending an attempt, when the daily allowance is used up", async () => {
    await queue("processor:daily-cap", "email");
    const resetsAt = new Date(Date.now() + ONE_DAY_IN_MS);
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async () => {
        throw new AppError("RATE_LIMITED", "O limite de e-mails de hoje foi atingido.", {
          details: { retryable: true, retryAt: resetsAt },
        });
      },
      tenantId,
    });

    const summary = await process();

    expect(summary).toMatchObject({ postponed: 1, failed: 0, sent: 0 });
    const row = await rowOf("processor:daily-cap");
    expect(row).toMatchObject({ status: "pending", attempts: 0 });
    expect(row?.nextAttemptAt).toEqual(resetsAt);
    // The held row would fall due inside later tests, which move their clock days ahead.
    await database
      .delete(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.dedupeKey, "processor:daily-cap"));
  });

  it("retries a failed e-mail later and gives up when attempts run out", async () => {
    await queue("processor:retry", "email");
    let now = new Date();
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async () => {
        throw new Error("Resend fora do ar");
      },
      tenantId,
      now: () => now,
    });
    await process();
    const afterFirst = await rowOf("processor:retry");
    expect(afterFirst).toMatchObject({ status: "pending", attempts: 1 });
    expect(afterFirst?.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
    const problems = await problemsLoggedBy(async () => {
      for (let attempt = 2; attempt <= NOTIFICATION_MAX_ATTEMPTS; attempt += 1) {
        now = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        await process();
      }
    });
    expect(await rowOf("processor:retry")).toMatchObject({
      status: "failed",
      attempts: NOTIFICATION_MAX_ATTEMPTS,
    });
    const gaveUp = problems.filter((problem) => problem.event === "notification.delivery_gave_up");
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]).toMatchObject({
      area: "email",
      message: expect.stringContaining("não foi entregue"),
    });
  });

  it("sends the e-mail of a reseller notice the person turned on", async () => {
    const sent: OutgoingEmail[] = [];
    await queue("processor:opted-in", "email", "store_expired");
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async (email) => {
        sent.push(email);
      },
      tenantId,
    });

    const summary = await process();

    expect(summary).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(1);
    expect((await rowOf("processor:opted-in"))?.status).toBe("sent");
  });

  it("closes a queued e-mail of a team-only notice without sending it", async () => {
    const sent: OutgoingEmail[] = [];
    await queue("processor:bell-only", "email", "ticket_created");
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async (email) => {
        sent.push(email);
      },
      tenantId,
    });

    const summary = await process();

    expect(summary).toMatchObject({ sent: 0, skipped: 1 });
    expect(sent).toEqual([]);
    expect((await rowOf("processor:bell-only"))?.status).toBe("skipped");
  });

  it("skips push, which is not configured yet, without retrying", async () => {
    await queue("processor:push", "push");
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async () => undefined,
      tenantId,
    });
    expect(await process()).toMatchObject({ skipped: 1 });
    expect((await rowOf("processor:push"))?.status).toBe("skipped");
  });

  it("queues the reminder of a parcel that left without its supplier being paid", async () => {
    const supplier = await createTestSupplierProduct(database, {
      sku: `UNPAID-${crypto.randomUUID()}`,
      title: "Camiseta",
      costCents: 2995,
      suggestedPriceCents: 5000,
      stock: 10,
    });
    const unpaid = await createTestTenants(database, 1);
    await database.insert(schema.member).values({
      id: crypto.randomUUID(),
      organizationId: unpaid.first,
      userId: recipientId,
      role: "owner",
      createdAt: new Date(),
    });
    await unpaidShippedParcel(unpaid.first, supplier);
    const process = createNotificationDeliveryProcessor({
      database,
      appUrl: "https://app.sellbridge.test",
      sendEmail: async () => undefined,
      tenantId: unpaid.first,
    });

    await process();

    const reminders = await database
      .select({ event: schema.notificationDeliveries.event })
      .from(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.tenantId, unpaid.first));
    await unpaid.cleanup();
    await supplier.cleanup();
    expect(reminders).toContainEqual({ event: "supplier_payment_due" });
  });
});
