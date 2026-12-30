import { OUT_OF_STOCK_CANCEL_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { describe, expect, it } from "vitest";
import { presentNotification, presentNotificationFeed } from "./notification-presenter";

const at = new Date(Date.UTC(2026, 9, 9, 12));

describe("presentNotification", () => {
  it("tells the reseller which listing was paused, why, and where to see it", () => {
    const notification = presentNotification({
      kind: "listing_unavailable",
      entityId: "listing-4",
      at,
      listingTitle: "Moletom canguru - Rosa",
      reason: "product_inactive",
    });
    expect(notification).toMatchObject({
      id: "unavailable:listing-4",
      kind: "listing_unavailable",
    });
    expect(notification.title).toBe("Anúncio pausado: Moletom canguru - Rosa");
    expect(notification.detail).toBe("Produto indisponível no fornecedor.");
    expect(notification.href).toBe("/publicacoes?query=Moletom%20canguru%20-%20Rosa");
  });

  it("keeps the fix in the bell line when the cost passed the price", () => {
    const notification = presentNotification({
      kind: "listing_unavailable",
      entityId: "listing-5",
      at,
      listingTitle: "Moletom canguru - Rosa",
      reason: "cost_above_price",
    });
    expect(notification.detail).toBe("Custo subiu. Aumente o preço para vender.");
  });

  it("shows a raised marketplace fee as it was worded and leads to the listings", () => {
    const notification = presentNotification({
      kind: "marketplace_fee_raised",
      entityId: "notice-1",
      at,
      title: "A tarifa da Shopee subiu",
      detail: "Os anúncios que ainda dão lucro continuam no ar.",
    });
    expect(notification).toEqual({
      kind: "marketplace_fee_raised",
      at,
      id: "fee-raised:notice-1",
      title: "A tarifa da Shopee subiu",
      detail: "Os anúncios que ainda dão lucro continuam no ar.",
      href: "/publicacoes",
    });
  });

  it("tells the reseller which product is short without promising a refund", () => {
    const notification = presentNotification({
      kind: "stock_shortage",
      entityId: "order-9",
      at,
      externalOrderId: "ML-9",
      productTitle: "Moletom canguru - Rosa",
    });
    expect(notification).toMatchObject({ id: "shortage:order-9", kind: "stock_shortage" });
    expect(notification.title).toBe("Falta estoque para o pedido #ML-9");
    expect(notification.detail).toBe(
      "O fornecedor está sem unidades de Moletom canguru - Rosa. Acompanhe a situação pelo pedido.",
    );
    expect(notification.href).toBe("/pedidos/order-9");
  });

  it("shows the cancellation and where to follow the refund without claiming it completed", () => {
    const notification = presentNotification({
      kind: "shipment_cancelled",
      entityId: "order-9",
      shipmentId: "shipment-3",
      at,
      externalOrderId: "ML-9",
      supplierName: "Brás Atacado Masculino",
      reason: OUT_OF_STOCK_CANCEL_NOTE,
    });
    expect(notification.title).toBe("Envio cancelado por falta de estoque no pedido #ML-9");
    expect(notification.detail).toBe(
      "Cancele a venda no marketplace e acompanhe a devolução do valor pago ao fornecedor pelo pedido.",
    );
    expect(notification.href).toBe("/pedidos/order-9");
  });

  it("tells the supplier not to ship a parcel cancelled for lateness", () => {
    const notification = presentNotification({
      kind: "parcel_late_cancelled",
      entityId: "shipment-3",
      at,
      externalOrderId: "ML-9",
    });

    expect(notification.title).toBe("Não envie o pedido #ML-9");
    expect(notification.href).toBe("/fornecedor/painel/pedidos?tab=closed&query=ML-9");
  });

  it("tells the reseller a supplier cancelled, why, and what to do next", () => {
    const notification = presentNotification({
      kind: "shipment_cancelled",
      entityId: "order-9",
      shipmentId: "shipment-3",
      at,
      externalOrderId: "ML-9",
      supplierName: "Brás Atacado Masculino",
      reason: "Produto em falta no depósito",
    });
    expect(notification).toMatchObject({
      id: "shipment-cancelled:shipment-3",
      kind: "shipment_cancelled",
    });
    expect(notification.title).toBe("Brás Atacado Masculino cancelou o envio do pedido #ML-9");
    expect(notification.detail).toBe(
      "Motivo: Produto em falta no depósito. Reencaminhe ao fornecedor ou cancele a venda.",
    );
    expect(notification.href).toBe("/pedidos/order-9");
  });

  it("tells the reseller a note was issued and leads to the order with its files", () => {
    const notification = presentNotification({
      kind: "invoice_issued",
      entityId: "order-4",
      invoiceId: "invoice-7",
      at,
      externalOrderId: "ML-10",
      supplierName: "Casa Norte",
      invoiceNumber: "1234",
    });

    expect(notification).toMatchObject({
      id: "invoice-issued:invoice-7",
      title: "Nota fiscal nº 1234 emitida no pedido #ML-10",
      detail: "Casa Norte emitiu a nota. Baixe o XML e o DANFE no pedido.",
      href: "/pedidos/order-4",
    });
  });

  it("names an issued note without a number when the ERP sent none", () => {
    const notification = presentNotification({
      kind: "invoice_issued",
      entityId: "order-4",
      invoiceId: "invoice-7",
      at,
      externalOrderId: "ML-10",
      supplierName: "Casa Norte",
      invoiceNumber: null,
    });

    expect(notification.title).toBe("Nota fiscal emitida no pedido #ML-10");
  });

  it("tells the reseller an order was delivered and leads to it", () => {
    const notification = presentNotification({
      kind: "order_delivered",
      entityId: "order-4",
      at,
      externalOrderId: "ML-10",
    });

    expect(notification).toMatchObject({
      id: "delivered:order-4",
      title: "Pedido #ML-10 entregue",
      href: "/pedidos/order-4",
    });
  });

  it("sends the supplier from a stopped note to the orders with a problem", () => {
    const notification = presentNotification({
      kind: "invoice_stopped",
      entityId: "shipment-4",
      at,
      externalOrderId: "ML-10",
    });

    expect(notification).toMatchObject({
      id: "invoice-stopped:shipment-4",
      title: "Nota fiscal com problema no pedido #ML-10",
      href: "/fornecedor/painel/pedidos?tab=problem",
    });
  });

  it.each([
    [
      "accept_overdue",
      "Aceite atrasado no pedido #ML-9",
      "Brás Atacado Masculino ainda não aceitou o pedido. Fale com o fornecedor.",
    ],
    [
      "dispatch_overdue",
      "Despacho atrasado no pedido #ML-9",
      "Brás Atacado Masculino passou do prazo para despachar. Fale com o fornecedor.",
    ],
    [
      "delivery_overdue",
      "Entrega atrasada no pedido #ML-9",
      "Passou da data prevista e o pacote de Brás Atacado Masculino não foi entregue. Confira o rastreio.",
    ],
    [
      "awaiting_confirmation",
      "Confirme a entrega do pedido #ML-9",
      "O pacote de Brás Atacado Masculino foi enviado há mais de 7 dias. Se chegou, marque como entregue.",
    ],
  ] as const)("tells the reseller what is late (%s) and what to do", (delay, title, detail) => {
    const notification = presentNotification({
      kind: "shipment_late",
      entityId: "order-9",
      shipmentId: "shipment-3",
      at,
      externalOrderId: "ML-9",
      supplierName: "Brás Atacado Masculino",
      delay,
      reader: "reseller",
    });
    expect(notification).toMatchObject({
      id: `shipment-late:shipment-3:${delay}`,
      kind: "shipment_late",
    });
    expect(notification.title).toBe(title);
    expect(notification.detail).toBe(detail);
    expect(notification.href).toBe("/pedidos/order-9");
  });

  it("tells the supplier it missed the posting time and leads to its late orders", () => {
    const notification = presentNotification({
      kind: "shipment_late",
      entityId: "order-9",
      shipmentId: "shipment-3",
      at,
      externalOrderId: "ML-9",
      supplierName: "Brás Atacado Masculino",
      delay: "dispatch_overdue",
      reader: "supplier",
    });

    expect(notification.title).toBe("Despacho atrasado no pedido #ML-9");
    expect(notification.detail).toBe(
      "Passou do prazo para postar. Poste hoje ou avise o revendedor pelo pedido.",
    );
    expect(notification.href).toBe("/fornecedor/painel/pedidos?tab=problem&query=ML-9");
  });

  it("shows a sale with its total and leads to the order in the financial report", () => {
    const notification = presentNotification({
      kind: "sale",
      entityId: "order-1",
      at,
      externalOrderId: "MOCK ORD/1",
      totalCents: 4990,
      storeName: "Ana Moda",
      product: null,
    });
    expect(notification).toMatchObject({ id: "sale:order-1", kind: "sale", at });
    // Currency formatting puts a no-break space after "R$".
    expect(notification.title).toMatch(/^Nova venda de R\$\s49,90$/);
    expect(notification.detail).toBe("MOCK ORD/1 · Ana Moda");
    expect(notification.href).toBe("/financeiro/extrato?query=MOCK%20ORD%2F1");
  });

  it("names a sale by what it sold and keeps the picture for the bell", () => {
    const product = {
      title: "Moletom canguru - Rosa",
      imageUrl: null,
      categoryName: "Moda feminina",
    };
    const notification = presentNotification({
      kind: "sale",
      entityId: "order-2",
      at,
      externalOrderId: "MOCK-2",
      totalCents: 12590,
      storeName: "Ana Moda",
      product,
    });
    expect(notification.detail).toBe("Moletom canguru - Rosa · Ana Moda");
    expect(notification.href).toBe("/financeiro/extrato?query=MOCK-2");
    expect(notification.product).toEqual(product);
  });

  it("explains a refused publication, falling back when there is no reason", () => {
    const notification = presentNotification({
      kind: "listing_error",
      entityId: "target-1",
      at,
      listingTitle: "Vestido floral",
      errorReason: null,
    });
    expect(notification).toEqual({
      id: `listing:target-1:${at.getTime()}`,
      kind: "listing_error",
      title: "Publicação recusada: Vestido floral",
      detail: "O marketplace recusou sem dizer o motivo. Abra a publicação para tentar de novo.",
      at,
      href: "/publicacoes?status=error",
    });
  });

  it("asks to reconnect a store with its marketplace name", () => {
    const notification = presentNotification({
      kind: "store_problem",
      problem: "access",
      entityId: "store-1",
      at,
      storeName: "Ana Casa",
    });
    expect(notification).toMatchObject({
      id: `store:store-1:${at.getTime()}`,
      title: "Ana Casa precisa ser reconectada",
      detail: "Pedidos e estoque estão parados nesta loja.",
      href: "/lojas",
    });
  });

  it("asks to fix the purchase address of a store that buys at its supplier", () => {
    const notification = presentNotification({
      kind: "store_problem",
      problem: "buyer_address",
      entityId: "store-1",
      at,
      storeName: "Ana Casa",
    });

    expect(notification).toMatchObject({
      id: `store-address:store-1:${at.getTime()}`,
      title: "Ana Casa: compras indo para o fornecedor",
      href: "/lojas",
    });
  });

  it("sends a store that lacks its supplier's new address to the stores page", () => {
    const notification = presentNotification({
      kind: "store_pickup_address",
      marketplace: "shopee",
      entityId: "store-1",
      at,
      storeName: "Ana Casa",
    });

    expect(notification).toMatchObject({
      id: "store-pickup:store-1",
      title: "Ana Casa: falta o endereço do fornecedor na Shopee",
      href: "/lojas",
    });
  });

  it("names Mercado Livre in a pickup notice for a Mercado Livre store", () => {
    const notification = presentNotification({
      kind: "store_pickup_address",
      marketplace: "mercado_livre",
      entityId: "store-2",
      at,
      storeName: "Ana Moda",
    });

    expect(notification).toMatchObject({
      title: "Ana Moda: confira o endereço de coleta no Mercado Livre",
      href: "/lojas",
    });
  });

  it("leads a support reply to its ticket", () => {
    const notification = presentNotification({
      kind: "support_reply",
      entityId: "ticket-1",
      at,
      subject: "Dúvida de frete",
    });
    expect(notification).toMatchObject({
      id: `ticket:ticket-1:${at.getTime()}`,
      title: "O suporte respondeu",
      detail: "Dúvida de frete",
      href: "/suporte/ticket-1",
    });
  });

  it("names a message the team sent first as coming from the team", () => {
    const notification = presentNotification({
      kind: "support_reply",
      entityId: "ticket-2",
      at,
      subject: "A Shopee já está liberada",
      fromTeam: true,
    });

    expect(notification).toMatchObject({
      title: "Mensagem da equipe SellBridge",
      detail: "A Shopee já está liberada",
      href: "/suporte/ticket-2",
    });
  });
});

describe("orders waiting for a review", () => {
  // Regression: the bell sent the reseller to /pedidos on the operations tab, so the orders it
  // named were nowhere to be seen.
  it("opens the orders page on the reviews tab, filtered to the pending ones", () => {
    const notification = presentNotification({
      kind: "review_pending",
      entityId: "reviews",
      pending: 3,
      at,
    });
    expect(notification.href).toBe("/pedidos?view=reviews&review=pending");
  });
});

describe("parcels sent or delivered without paying the supplier", () => {
  const due = {
    kind: "supplier_payment_due",
    entityId: "order-1",
    externalOrderId: "2000001",
    supplierName: "BH Beauty",
    at,
  } as const;

  it("opens the order of the only unpaid parcel", () => {
    expect(presentNotification({ ...due, parcels: 1 })).toMatchObject({
      title: "Falta pagar o fornecedor",
      detail: "Pedido #2000001: BH Beauty ainda não recebeu por este pacote.",
      href: "/pedidos/order-1",
    });
  });

  it("opens the list of unpaid orders when there are several", () => {
    expect(presentNotification({ ...due, parcels: 4 })).toMatchObject({
      title: "Falta pagar o fornecedor em 4 pacotes",
      href: "/pedidos?view=operations&stage=payment_due",
    });
  });
});

describe("presentNotificationFeed", () => {
  it("keeps the unread count and the last time the user looked", () => {
    const presented = presentNotificationFeed({
      events: [{ kind: "support_reply", entityId: "ticket-1", at, subject: "Oi" }],
      unread: 1,
      seenAt: null,
    });
    expect(presented.items.map((item) => item.id)).toEqual([`ticket:ticket-1:${at.getTime()}`]);
    expect(presented).toMatchObject({ unread: 1, seenAt: null });
  });
});

describe("an order message in the bell", () => {
  it("says the supplier wrote and opens the order, without the message", () => {
    const presented = presentNotification({
      kind: "order_message",
      from: "supplier",
      entityId: "order-1",
      at,
      externalOrderId: "2000012345",
      supplierName: "Ateliê Divinópolis",
    });
    expect(presented).toMatchObject({
      title: "Nova mensagem do fornecedor",
      detail: "Pedido 2000012345 · Ateliê Divinópolis",
      href: "/pedidos/order-1",
    });
  });

  it("tells the supplier a store wrote and opens the order in its Pedidos tab", () => {
    const presented = presentNotification({
      kind: "order_message",
      from: "reseller",
      entityId: "shipment-1",
      at,
      externalOrderId: "2000012345",
      storeName: "Loja da Ana",
      supplierTab: "shipped",
    });
    expect(presented).toMatchObject({
      title: "Nova mensagem da loja",
      detail: "Pedido 2000012345 · Loja da Ana",
      href: "/fornecedor/painel/pedidos?tab=shipped&query=2000012345",
    });
  });
});

describe("a buyer's request to cancel", () => {
  const request = {
    kind: "cancel_requested",
    entityId: "entity-1",
    at,
    externalOrderId: "2612ABC",
  } as const;

  it("tells the supplier not to post and opens the order among the problems", () => {
    expect(presentNotification({ ...request, viewer: "supplier" })).toMatchObject({
      title: "Não poste ainda: o comprador pediu para cancelar",
      detail: "Pedido #2612ABC. Guarde o produto separado até a Shopee decidir.",
      href: "/fornecedor/painel/pedidos?tab=problem&query=2612ABC",
    });
  });

  it("tells the reseller where the order stands and opens it", () => {
    const presented = presentNotification({ ...request, viewer: "reseller", stage: "unpaid" });

    expect(presented).toMatchObject({
      title: "O comprador pediu para cancelar: pedido #2612ABC",
      href: "/pedidos/entity-1",
    });
    expect(presented.detail).toContain("antes de pagar o fornecedor");
  });

  it("tells the supplier it may post once Shopee keeps the sale", () => {
    const refused = { ...request, kind: "cancel_refused", viewer: "supplier" } as const;

    expect(presentNotification(refused)).toMatchObject({
      title: "Pode postar: o pedido continua valendo",
      href: "/fornecedor/painel/pedidos?query=2612ABC",
    });
  });

  it("opens the reseller's own order when it posts from its own stock", () => {
    const refused = { ...request, kind: "cancel_refused", viewer: "reseller" } as const;

    expect(presentNotification(refused)).toMatchObject({
      title: "Pode postar: o pedido continua valendo",
      detail: "Pedido #2612ABC. A Shopee não cancelou a venda.",
      href: `/pedidos/${request.entityId}`,
    });
  });
});
