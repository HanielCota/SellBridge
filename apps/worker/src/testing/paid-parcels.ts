import { randomUUID } from "node:crypto";
import { type Database, schema } from "@sellbridge/database";
import {
  forwardOrder,
  upsertMarketplaceOrder,
  upsertSupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import type { MarketplaceOrder } from "@sellbridge/marketplaces";
import type { AsaasContext, AsaasPayment, AsaasSettings } from "@sellbridge/payments/asaas";
import { eq } from "drizzle-orm";

/** Where the reseller's money sits: the supplier's own Asaas account, or one SellBridge protects. */
export const ACCOUNT_KINDS = ["own", "protected"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

const HOUR_IN_MS = 60 * 60 * 1000;
const DAY_IN_MS = 24 * HOUR_IN_MS;
const WALLET = "wallet_sellbridge";
const COST_CENTS = 1000;
const FEE_CENTS = 40;

export const TEST_ASAAS_SETTINGS: AsaasSettings = {
  apiUrl: "https://asaas.test/v3",
  apiKey: "platform-key",
  walletId: WALLET,
  webhookToken: "t".repeat(40),
};

/** Tokens are stored as they are: these tests never reach a real account. */
export const PLAIN_CIPHER: AsaasContext["cipher"] = {
  encrypt: (value) => value,
  decrypt: (value) => value,
};

export const PARCEL_ADDRESS = {
  recipient: "Maria Silva",
  street: "Rua das Flores",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "São Paulo",
  state: "SP",
  postalCode: "01001-000",
};

type RefundAnswer = "taken" | "lost" | "refused";

interface AsaasMemory {
  readonly charges: Map<string, AsaasPayment>;
  readonly refundRequests: string[];
  answer: RefundAnswer;
}

function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

async function answerRefund(memory: AsaasMemory, chargeId: string): Promise<Response> {
  memory.refundRequests.push(chargeId);
  // Long enough for a second request made at the same moment to overlap this one.
  await new Promise((resolve) => setTimeout(resolve, 40));
  if (memory.answer === "refused") {
    return reply({ errors: [{ code: "invalid_action", description: "Sem saldo." }] }, 400);
  }
  const charge = memory.charges.get(chargeId);
  if (charge === undefined) {
    return reply({}, 404);
  }
  const refunded = { ...charge, refunds: [{ status: "PENDING", value: charge.value }] };
  memory.charges.set(chargeId, refunded);
  if (memory.answer === "lost") {
    throw new TypeError("fetch failed");
  }
  return reply(refunded);
}

/** Asaas in memory: keeps its charges and counts every refund it was asked for. */
export function createFakeAsaas() {
  const memory: AsaasMemory = { charges: new Map(), refundRequests: [], answer: "taken" };
  const { charges, refundRequests } = memory;
  const deleted: string[] = [];

  async function fetchImplementation(
    url: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const { pathname } = new URL(url instanceof Request ? url.url : url);
    const chargeId = /\/payments\/([^/]+)/.exec(pathname)?.[1];
    if (chargeId === undefined) {
      return reply({ data: [...charges.values()], hasMore: false });
    }
    if (init?.method === "POST" && pathname.endsWith("/refund")) {
      return answerRefund(memory, chargeId);
    }
    if (init?.method === "DELETE") {
      deleted.push(chargeId);
      charges.delete(chargeId);
      return reply({ deleted: true, id: chargeId });
    }
    const charge = charges.get(chargeId);
    return charge === undefined ? reply({}, 404) : reply(charge);
  }

  return {
    fetchImplementation,
    refundRequests,
    deleted,
    answerRefundsWith(next: RefundAnswer) {
      memory.answer = next;
    },
    setCharge(charge: AsaasPayment) {
      charges.set(charge.id, charge);
    },
    changeCharge(chargeId: string, change: Partial<AsaasPayment>) {
      const charge = charges.get(chargeId);
      if (charge === undefined) {
        throw new Error(`No charge ${chargeId}`);
      }
      charges.set(chargeId, { ...charge, ...change });
    },
    reset() {
      charges.clear();
      refundRequests.length = 0;
      deleted.length = 0;
      memory.answer = "taken";
    },
  };
}
export type FakeAsaas = ReturnType<typeof createFakeAsaas>;

/** Connects the supplier's Asaas account, whose key the fake accepts. */
export async function connectTestAsaasAccount(database: Database, supplierId: string) {
  await upsertSupplierPaymentAccount(database, {
    supplierId,
    provider: "asaas",
    userId: null,
    providerAccountId: randomUUID(),
    tokens: {
      accessTokenEnc: "supplier-key",
      refreshTokenEnc: "unused",
      expiresAt: new Date(Date.now() + 365 * DAY_IN_MS),
    },
  });
}

function chargeOf(input: {
  id: string;
  paymentId: string;
  kind: AccountKind;
  now: Date;
}): AsaasPayment {
  const guaranteeEndsOn = new Date(input.now.getTime() + 25 * DAY_IN_MS).toISOString().slice(0, 10);
  return {
    id: input.id,
    status: "RECEIVED",
    value: COST_CENTS / 100,
    billingType: "PIX",
    externalReference: input.paymentId,
    paymentDate: input.now.toISOString().slice(0, 10),
    split: [{ id: "split_1", walletId: WALLET, fixedValue: FEE_CENTS / 100, status: "PENDING" }],
    refunds: [],
    escrow:
      input.kind === "own"
        ? null
        : { id: `esc_${input.id}`, status: "ACTIVE", expirationDate: guaranteeEndsOn },
  };
}

export interface PaidParcelInput {
  tenantId: string;
  storeId: string;
  supplierId: string;
  productId: string;
  kind: AccountKind;
  /** When the sale came in, was forwarded and paid. */
  paidAt: Date;
  now: Date;
}

/** The sale as its marketplace reports it. */
export function saleOf(
  externalOrderId: string,
  orderedAt: Date,
  status: MarketplaceOrder["status"],
): MarketplaceOrder {
  return {
    externalOrderId,
    status,
    totalCents: 5000,
    buyerName: "Comprador",
    orderedAt,
    items: [{ externalListingId: "none", title: "Item", quantity: 1, unitPriceCents: 5000 }],
  };
}

/** One sale forwarded to the supplier at `paidAt`, not paid yet. */
async function createForwardedParcel(database: Database, input: PaidParcelInput) {
  const externalOrderId = randomUUID();
  const sale = saleOf(externalOrderId, input.paidAt, "paid");
  const { orderId } = await upsertMarketplaceOrder(database, input.tenantId, input.storeId, sale);
  await database
    .update(schema.orderItems)
    .set({ supplierProductId: input.productId, unitCostCents: COST_CENTS })
    .where(eq(schema.orderItems.orderId, orderId));
  const [link] = await forwardOrder(database, input.tenantId, {
    orderId,
    address: PARCEL_ADDRESS,
    notes: "",
  });
  if (link === undefined) {
    throw new Error("The order was not forwarded");
  }
  const { shipmentId } = link;
  await database
    .update(schema.shipmentEvents)
    .set({ createdAt: input.paidAt })
    .where(eq(schema.shipmentEvents.shipmentId, shipmentId));
  return { orderId, externalOrderId, shipmentId };
}

/** One sale forwarded to the supplier and paid through SellBridge at `paidAt`. */
export async function createPaidParcel(
  database: Database,
  asaas: FakeAsaas,
  input: PaidParcelInput,
) {
  const parcel = await createForwardedParcel(database, input);
  const chargeId = `pay_${randomUUID()}`;
  const [payment] = await database
    .insert(schema.shipmentPayments)
    .values({
      shipmentId: parcel.shipmentId,
      supplierId: input.supplierId,
      provider: "asaas",
      status: "approved",
      amountCents: COST_CENTS,
      platformFeeCents: FEE_CENTS,
      platformFeeBasisPoints: 400,
      directToSupplier: input.kind === "own",
      providerPaymentId: chargeId,
      preferenceId: chargeId,
      paidAt: input.paidAt,
    })
    .returning();
  if (payment === undefined) {
    throw new Error("The payment was not recorded");
  }
  await database.insert(schema.shipmentPaymentCheckouts).values({
    shipmentPaymentId: payment.id,
    preferenceId: chargeId,
    amountCents: COST_CENTS,
    platformFeeCents: FEE_CENTS,
  });
  asaas.setCharge(
    chargeOf({ id: chargeId, paymentId: payment.id, kind: input.kind, now: input.now }),
  );
  return { ...parcel, paymentId: payment.id, chargeId };
}
