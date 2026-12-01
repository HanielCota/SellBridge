import { describe, expect, it } from "vitest";
import { formatCents } from "./money.ts";
import { notificationContentSchema } from "./notification-content.ts";
import {
  channelEnabled,
  invoiceAttentionContent,
  invoiceAuthorizedContent,
  listingFailedContent,
  newTicketContent,
  orderDeliveredContent,
  salePaidContent,
  shipmentLateContent,
  shipmentProblemContent,
  storeExpiredContent,
  supportReplyContent,
} from "./notification-events.ts";

const sale = {
  orderId: "o-1",
  externalOrderId: "2000001",
  totalCents: 12_990,
  firstItemTitle: "Fone sem fio",
  itemCount: 3,
};

const EMAIL_KEPT = [
  "store_expired",
  "marketplace_claim",
  "shipment_problem",
  "receiving_account_needed",
] as const;

const EMAIL_REMOVED = [
  "sale_paid",
  "shipment_late",
  "order_delivered",
  "listing_failed",
  "support_reply",
  "order_message",
  "supplier_conversation",
  "invoice_authorized",
  "invoice_attention",
  "store_buyer_address",
  "store_order_message",
  "ticket_created",
  "receiving_account_waiting",
] as const;

const BELL_ONLY_FOR_TEAM = new Set(["ticket_created", "receiving_account_waiting"]);

describe("channelEnabled", () => {
  it("uses the event default when the person never chose", () => {
    expect(channelEnabled("store_expired", "email", undefined)).toBe(true);
    expect(channelEnabled("order_delivered", "push", undefined)).toBe(false);
  });

  it("follows the saved choice", () => {
    expect(channelEnabled("store_expired", "email", false)).toBe(false);
    expect(channelEnabled("order_delivered", "push", true)).toBe(true);
  });

  it("never sends on a channel the event cannot use", () => {
    expect(channelEnabled("invoice_authorized", "push", true)).toBe(false);
  });

  it.each(EMAIL_KEPT)("still e-mails %s", (event) => {
    expect(channelEnabled(event, "email", undefined)).toBe(true);
  });

  it.each(EMAIL_REMOVED)("no longer e-mails %s, even to who had switched it on", (event) => {
    expect(channelEnabled(event, "email", undefined)).toBe(false);
    expect(channelEnabled(event, "email", true)).toBe(false);
  });

  it.each(EMAIL_REMOVED.filter((event) => !BELL_ONLY_FOR_TEAM.has(event)))(
    "keeps %s in the bell",
    (event) => {
      expect(channelEnabled(event, "in_app", undefined)).toBe(true);
    },
  );
});

describe("salePaidContent", () => {
  it("says what was sold, for how much, and asks to organize the supplier payment", () => {
    const content = salePaidContent(sale);
    expect(content.subject).toBe(`Venda paga de ${formatCents(12_990)}`);
    expect(content.heading).toBe("Você vendeu Fone sem fio e mais 2 itens");
    expect(content.paragraphs.join(" ")).toContain("Organize seu pagamento ao fornecedor");
    expect(content.actionPath).toBe("/pedidos/o-1");
  });

  it("falls back to the order code when no item is known", () => {
    expect(salePaidContent({ ...sale, firstItemTitle: null, itemCount: 0 }).heading).toBe(
      "Você vendeu o pedido 2000001",
    );
  });
});

describe("every event renders valid content", () => {
  it.each([
    salePaidContent(sale),
    orderDeliveredContent({ orderId: "o-1", externalOrderId: "2000001" }),
    shipmentLateContent({
      orderId: "o-1",
      externalOrderId: "2000001",
      supplierName: "Casa Norte",
      delay: "dispatch_overdue",
    }),
    storeExpiredContent({ storeName: "Loja Centro" }),
    listingFailedContent({ listingTitle: "Fone", reason: null }),
    supportReplyContent({ ticketId: "t-1", subject: "Pedido atrasado" }),
    invoiceAuthorizedContent({
      orderId: "o-1",
      shipmentId: "8a6e0804-2bd0-4672-b79a-d4b259a1b2a0",
      externalOrderId: "2000001",
      supplierName: "Casa Norte",
      invoiceNumber: "1234",
    }),
    invoiceAttentionContent({ externalOrderId: "2000001" }),
    newTicketContent({
      ticketId: "t-1",
      subject: "Repasse",
      storeName: "Loja Centro",
      categoryLabel: "Pagamento ou repasse",
    }),
  ])("%#", (content) => {
    expect(notificationContentSchema.safeParse(content).success).toBe(true);
  });
});

describe("invoice authorized notice", () => {
  it("reaches the reseller in the bell only, opening the order with the note", () => {
    const content = invoiceAuthorizedContent({
      orderId: "o-1",
      shipmentId: "8a6e0804-2bd0-4672-b79a-d4b259a1b2a0",
      externalOrderId: "2000001",
      supplierName: "Casa Norte",
      invoiceNumber: "1234",
    });

    expect(content.invoiceShipmentId).toBe("8a6e0804-2bd0-4672-b79a-d4b259a1b2a0");
    expect(content.actionPath).toBe("/pedidos/o-1");
    expect(channelEnabled("invoice_authorized", "email", undefined)).toBe(false);
    expect(channelEnabled("invoice_authorized", "in_app", undefined)).toBe(true);
  });
});

describe("invoice attention notice", () => {
  it("tells the supplier in the bell only, opening the orders with a problem", () => {
    const content = invoiceAttentionContent({ externalOrderId: "2000001" });

    expect(content.subject).toBe("Nota fiscal com problema: pedido #2000001");
    expect(content.actionPath).toBe("/fornecedor/painel/pedidos?tab=problem");
    expect(channelEnabled("invoice_attention", "email", undefined)).toBe(false);
    expect(channelEnabled("invoice_attention", "in_app", undefined)).toBe(true);
  });
});

describe("shipmentProblemContent for a returned parcel", () => {
  const returned = { orderId: "order-1", externalOrderId: "ML-1", problem: "returned" } as const;

  it("asks the reseller to tell the supplier why the buyer sent it back", () => {
    const content = shipmentProblemContent({ ...returned, recipient: "reseller" });

    expect(content.paragraphs).toContain(
      "Abra o pedido e conte ao fornecedor por que o comprador devolveu.",
    );
  });

  it("asks the supplier to check the product before its deadline", () => {
    const content = shipmentProblemContent({ ...returned, recipient: "supplier" });

    expect(content.paragraphs.join(" ")).toContain("dentro do prazo");
  });
});
