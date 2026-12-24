import { describe, expect, it } from "vitest";
import { formatCents } from "./money.ts";
import { notificationContentSchema } from "./notification-content.ts";
import {
  channelEnabled,
  NOTIFICATION_EVENTS,
  type NotificationEventName,
  invoiceAttentionContent,
  invoiceAuthorizedContent,
  listingFailedContent,
  listingLossPausedContent,
  marketplaceFeeRaisedContent,
  newTicketContent,
  orderDeliveredContent,
  orderMessageContent,
  saleUndoneContent,
  salePaidContent,
  shipmentLateContent,
  shipmentProblemContent,
  storeExpiredContent,
  storePickupAddressContent,
  supplierPaymentsDueContent,
  supportReplyContent,
} from "./notification-events.ts";

const sale = {
  orderId: "o-1",
  externalOrderId: "2000001",
  totalCents: 12_990,
  firstItemTitle: "Fone sem fio",
  itemCount: 3,
};

it("uses Mercado Livre instructions in the pickup address notification", () => {
  const content = storePickupAddressContent({
    storeName: "Ana Moda",
    supplierName: "Fábrica",
    marketplace: "mercado_livre",
  });

  expect(content.preview).toBe("Confira o endereço de coleta da loja no Mercado Livre.");
  expect(notificationContentSchema.safeParse(content).success).toBe(true);
});

it("says which marketplace raised its fee and that the listings that still pay stay on sale", () => {
  const content = marketplaceFeeRaisedContent("mercado_livre");

  expect(content.subject).toBe("A tarifa do Mercado Livre subiu");
  expect(content.preview).toBe("Anúncios no ar, mas com lucro menor.");
  expect(notificationContentSchema.safeParse(content).success).toBe(true);
});

const BELL_ONLY_FOR_TEAM = new Set<NotificationEventName>([
  "ticket_created",
  "receiving_account_waiting",
]);
/** A listing paused at a loss is e-mailed unasked (Guilherme, 19/12/2026). */
const EMAILED_WITHOUT_ASKING: ReadonlySet<NotificationEventName> = new Set(["listing_loss_paused"]);

describe("channelEnabled", () => {
  it("uses the event default when the person never chose", () => {
    expect(channelEnabled("store_expired", "push", undefined)).toBe(true);
    expect(channelEnabled("order_delivered", "push", undefined)).toBe(false);
  });

  it("follows the saved choice", () => {
    expect(channelEnabled("store_expired", "push", false)).toBe(false);
    expect(channelEnabled("order_delivered", "push", true)).toBe(true);
  });

  it("never sends on a channel the event cannot use", () => {
    expect(channelEnabled("invoice_authorized", "push", true)).toBe(false);
  });

  it.each(
    NOTIFICATION_EVENTS.filter(
      (event) => !BELL_ONLY_FOR_TEAM.has(event) && !EMAILED_WITHOUT_ASKING.has(event),
    ),
  )("keeps e-mail of %s off until the person turns it on", (event) => {
    expect(channelEnabled(event, "email", undefined)).toBe(false);
    expect(channelEnabled(event, "email", true)).toBe(true);
  });

  it.each([...BELL_ONLY_FOR_TEAM])("never e-mails the team-only %s", (event) => {
    expect(channelEnabled(event, "email", true)).toBe(false);
  });

  it.each(NOTIFICATION_EVENTS.filter((event) => !BELL_ONLY_FOR_TEAM.has(event)))(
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
      recipient: "reseller",
    }),
    shipmentLateContent({
      orderId: "o-1",
      externalOrderId: "2000001",
      supplierName: "Casa Norte",
      delay: "dispatch_overdue",
      recipient: "supplier",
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

describe("listing failure notices", () => {
  it("keeps a long refusal in the body without exceeding the preview limit", () => {
    const reason = "A categoria exige informações adicionais. ".repeat(10).trim();
    const content = listingFailedContent({ listingTitle: "Bolsa", reason });

    expect(notificationContentSchema.parse(content).preview).toMatch(/…$/u);
    expect(content.paragraphs).toContain(reason);
  });

  it("accepts a blank refusal reason", () => {
    const content = listingFailedContent({ listingTitle: "Bolsa", reason: " " });

    expect(notificationContentSchema.parse(content).paragraphs[1]).toContain("ver o motivo");
  });
});

describe("listing paused at a loss", () => {
  it("is e-mailed even when the person never chose, since a loss must not wait for a visit", () => {
    expect(channelEnabled("listing_loss_paused", "email", undefined)).toBe(true);
    expect(channelEnabled("listing_loss_paused", "email", false)).toBe(false);
  });

  it("says the price that pays and opens the listing to adjust it", () => {
    const content = listingLossPausedContent({
      cause: "supplier_cost",
      listingTitle: "Bolsa Tiracolo",
      priceAdvice:
        "Com as taxas do Mercado Livre, o preço mínimo para não ter prejuízo é R$ 245,90",
    });

    expect(notificationContentSchema.parse(content).paragraphs).toContain(
      "Com as taxas do Mercado Livre, o preço mínimo para não ter prejuízo é R$ 245,90.",
    );
    expect(content.actionLabel).toBe("Ajustar preço");
    expect(content.actionPath).toBe("/publicacoes?query=Bolsa%20Tiracolo");
  });

  it("asks for a higher price when the floor check said nothing", () => {
    const content = listingLossPausedContent({
      cause: "supplier_cost",
      listingTitle: "Bolsa",
      priceAdvice: null,
    });

    expect(content.paragraphs[1]).toBe("Aumente o preço para voltar a ter lucro.");
  });

  it("blames the marketplace fees, not the supplier, when they are what changed", () => {
    const content = notificationContentSchema.parse(
      listingLossPausedContent({
        cause: "marketplace_fee",
        listingTitle: "Bolsa",
        priceAdvice: null,
      }),
    );

    expect(content.paragraphs[0]).toBe(
      "Com as taxas que o marketplace cobra hoje, cada venda de Bolsa dá prejuízo, então pausamos o anúncio.",
    );
    expect(`${content.preview} ${content.paragraphs.join(" ")}`).not.toContain("custo");
  });
});

describe("invoice authorized notice", () => {
  it("reaches the reseller in the bell, with e-mail off until turned on, opening the order", () => {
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
  it("tells the supplier in the bell, with e-mail off until turned on", () => {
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

describe("order message notice", () => {
  it("names the out-of-stock mark so the bell says the order is stuck", () => {
    const content = orderMessageContent({
      orderId: "o-1",
      externalOrderId: "2000001",
      outOfStock: true,
    });

    expect(content.subject).toBe("Sem estoque no pedido #2000001");
    expect(notificationContentSchema.safeParse(content).success).toBe(true);
  });

  it("keeps the plain new-message notice for any other message", () => {
    const content = orderMessageContent({
      orderId: "o-1",
      externalOrderId: "2000001",
      outOfStock: false,
    });

    expect(content.subject).toBe("Nova mensagem no pedido #2000001");
  });
});

describe("saleUndoneContent", () => {
  const returned = { orderId: "order-1", externalOrderId: "SIM-05", undo: "returned" } as const;

  it("tells the supplier the product comes back and to check it", () => {
    const content = saleUndoneContent({ ...returned, recipient: "supplier" });

    expect(content.heading).toBe("O produto volta para você");
    expect(content.paragraphs.join(" ")).toContain("confira se está tudo certo");
    expect(notificationContentSchema.safeParse(content).success).toBe(true);
  });

  it("tells the reseller the sale was undone and she has nothing to do", () => {
    const content = saleUndoneContent({ ...returned, recipient: "reseller" });

    expect(content.subject).toBe("Venda devolvida: pedido SIM-05");
    expect(content.paragraphs.join(" ")).toContain("você não precisa fazer nada");
    expect(content.actionPath).toBe("/pedidos/order-1");
  });
});

describe("supplierPaymentsDueContent", () => {
  const first = {
    orderId: "o-1",
    externalOrderId: "2000001",
    supplierName: "BH Beauty",
    delivered: true,
  };

  it("names the order when a single parcel is unpaid", () => {
    const content = notificationContentSchema.parse(
      supplierPaymentsDueContent({ first, parcels: 1 }),
    );

    expect(content.paragraphs[0]).toBe(
      "O pacote do pedido 2000001 já foi entregue, e BH Beauty ainda não recebeu por ele.",
    );
    expect(content.actionPath).toBe("/pedidos/o-1");
  });

  it("counts the parcels and opens the list when there are several", () => {
    const content = notificationContentSchema.parse(
      supplierPaymentsDueContent({ first, parcels: 3 }),
    );

    expect(content.heading).toBe("Falta pagar o fornecedor em 3 pacotes");
    expect(content.actionPath).toBe("/pedidos?view=operations&stage=payment_due");
  });

  it("goes to the bell by default, and by e-mail only when the reseller asks", () => {
    expect(channelEnabled("supplier_payment_due", "in_app", undefined)).toBe(true);
    expect(channelEnabled("supplier_payment_due", "email", undefined)).toBe(false);
  });
});
