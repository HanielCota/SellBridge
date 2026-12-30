import {
  LATE_CANCEL_NOTE,
  SUPPLIER_OUT_OF_STOCK_NOTE,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { describe, expect, it } from "vitest";
import {
  type NextStepInput,
  type NextStepItem,
  type NextStepShipment,
  orderNextStep,
  payLaterSentence,
  supplierCostCents,
} from "./order-next-step";

const NOW = new Date("2026-11-23T12:00:00Z");

const supplierItem: NextStepItem = {
  catalogKind: "supplier",
  supplierId: "supplier-1",
  supplierName: "BH Beauty",
  quantity: 2,
  unitCostCents: 1058,
};

const parcel: NextStepShipment = {
  id: "shipment-1",
  status: "forwarded",
  catalogKind: "supplier",
  supplierName: "BH Beauty",
  preparationHold: null,
  paymentDue: false,
  forwardedAt: new Date("2026-11-23T11:00:00Z"),
  acceptBy: new Date("2026-11-24T11:00:00Z"),
  dispatchBy: null,
  events: [],
  outOfStockCancelAt: null,
  delay: null,
};

const markedOutOfStock = {
  note: SUPPLIER_OUT_OF_STOCK_NOTE,
  createdAt: new Date("2026-11-23T11:30:00Z"),
};

function input(patch: Partial<NextStepInput>): NextStepInput {
  return {
    orderStatus: "paid",
    cancelRequestedAt: null,
    marketplace: "mercado_livre",
    items: [supplierItem],
    shipments: [],
    supplierPayCents: 2116,
    now: NOW,
    ...patch,
  };
}

/** Stands for the reseller's price: R$ 1,99 on top of each parcel. */
function withFixedFee(_supplierId: string, costCents: number): number {
  return costCents + 199;
}

describe("supplier cost of an order", () => {
  it("adds only the supplier items, times their quantity", () => {
    const own: NextStepItem = { ...supplierItem, catalogKind: "seller", unitCostCents: 999 };
    const unlinked: NextStepItem = { ...supplierItem, supplierId: null, catalogKind: null };

    const total = supplierCostCents([supplierItem, own, unlinked], withFixedFee);

    expect(total).toBe(2116 + 199);
  });

  it("prices each supplier's parcel once, whatever its number of items", () => {
    const sameSupplier: NextStepItem = { ...supplierItem, quantity: 1, unitCostCents: 500 };
    const other: NextStepItem = { ...supplierItem, supplierId: "supplier-2" };

    const total = supplierCostCents([supplierItem, sameSupplier, other], withFixedFee);

    expect(total).toBe(2116 + 500 + 199 + 2116 + 199);
  });

  it("says nothing to pay when the supplier cost is zero", () => {
    const free: NextStepItem = { ...supplierItem, unitCostCents: 0 };

    expect(payLaterSentence([free], 0)).toBeNull();
  });

  it("names the amount for one supplier and speaks of suppliers for two", () => {
    const other: NextStepItem = {
      ...supplierItem,
      supplierId: "supplier-2",
      supplierName: "Ateliê",
    };

    expect(payLaterSentence([supplierItem], 2116)).toMatch(
      /^Depois você paga R\$\s21,16 ao fornecedor/,
    );
    expect(payLaterSentence([supplierItem, other], 4232)).toContain("aos fornecedores");
  });

  it("offers the credit card first as the way to pay the supplier", () => {
    expect(payLaterSentence([supplierItem], 2116)).toContain("no cartão de crédito ou no Pix");
  });
});

describe("order next step", () => {
  it("asks to send a paid order with no parcel to the supplier, with what comes after", () => {
    const step = orderNextStep(input({}));

    expect(step.title).toBe("Falta enviar ao fornecedor");
    expect(step.tone).toBe("action");
    expect(step.action).toEqual({ kind: "forward", label: "Enviar ao fornecedor" });
    expect(step.detail).toMatch(/R\$\s21,16/);
  });

  it("asks to prepare the parcel when every item is the reseller's own", () => {
    const own: NextStepItem = { ...supplierItem, catalogKind: "seller" };

    const step = orderNextStep(input({ items: [own] }));

    expect(step.title).toBe("Falta preparar o envio");
    expect(step.action).toEqual({ kind: "forward", label: "Preparar o envio" });
  });

  it("asks to link the product to a supplier when a marketplace item has none", () => {
    const unlinked: NextStepItem = {
      ...supplierItem,
      catalogKind: null,
      supplierId: null,
      supplierName: null,
    };

    const step = orderNextStep(input({ items: [unlinked] }));

    expect(step.title).toBe("Falta ligar o produto ao fornecedor");
    expect(step.action).toEqual({ kind: "forward", label: "Ligar o produto" });
  });

  it("does not ask to link an item from a marketplace whose products cannot be linked on the order", () => {
    const unlinked: NextStepItem = {
      ...supplierItem,
      catalogKind: null,
      supplierId: null,
      supplierName: null,
    };

    const step = orderNextStep(input({ marketplace: "tiktok_shop", items: [unlinked] }));

    expect(step.tone).toBe("problem");
    expect(step.title).toBe("Produto sem fornecedor");
    expect(step.action).toEqual({ kind: "forward", label: "Ver o motivo" });
  });

  it("tells the reseller to wait while the buyer has not paid", () => {
    const step = orderNextStep(input({ orderStatus: "pending" }));

    expect(step.title).toBe("Espere o comprador pagar");
    expect(step.detail).toContain("pagamento for confirmado");
    expect(step.action).toBeNull();
  });

  it("tells the reseller a returned sale is undone and the product goes back, not on its way", () => {
    const delivered: NextStepShipment = { ...parcel, status: "delivered" };

    const step = orderNextStep(input({ orderStatus: "returned", shipments: [delivered] }));

    expect(step.title).toBe("Venda devolvida");
    expect(step.detail).toContain("volta para o fornecedor");
    expect(step.action).toBeNull();
  });

  it("tells the reseller a sale cancelled after shipping brings the product back", () => {
    const shipped: NextStepShipment = { ...parcel, status: "shipped" };

    const step = orderNextStep(input({ orderStatus: "cancelled", shipments: [shipped] }));

    expect(step.title).toBe("Venda cancelada depois do envio");
    expect(step.tone).toBe("waiting");
  });

  it("does not send the reseller's own shipped stock back to a supplier", () => {
    const ownShipped: NextStepShipment = { ...parcel, status: "shipped", catalogKind: "seller" };

    const step = orderNextStep(input({ orderStatus: "cancelled", shipments: [ownShipped] }));

    expect(step.title).not.toBe("Venda cancelada depois do envio");
    expect(step.detail ?? "").not.toContain("volta para o fornecedor");
  });

  it("says there is nothing to send on a cancelled sale", () => {
    const step = orderNextStep(input({ orderStatus: "cancelled" }));

    expect(step).toMatchObject({ title: "Venda cancelada", action: null, tone: "done" });
  });

  it("shows a forwarded order as sent and waiting for the supplier to accept", () => {
    const step = orderNextStep(input({ shipments: [parcel] }));

    expect(step.title).toMatch(/^Enviado ao fornecedor · /);
    expect(step.detail).toMatch(/^Esperando BH Beauty aceitar até /);
    expect(step.tone).toBe("waiting");
  });

  it("asks the reseller to talk to a supplier past its posting time instead of waiting", () => {
    const late: NextStepShipment = {
      ...parcel,
      status: "accepted",
      acceptBy: null,
      dispatchBy: new Date("2026-12-18T11:13:00-03:00"),
      delay: "dispatch_overdue",
    };

    const step = orderNextStep(
      input({ shipments: [late], now: new Date("2026-12-19T14:00:00-03:00") }),
    );

    expect(step).toEqual({
      tone: "problem",
      title: "Despacho atrasado",
      detail:
        "BH Beauty passou do prazo. O prazo para postar era ontem às 11:13. Fale com o fornecedor para saber quando o pacote sai.",
      action: { kind: "talk_to_supplier" },
    });
  });

  it("says the reseller does not pay yet while the supplier has no receiving account", () => {
    const held: NextStepShipment = { ...parcel, preparationHold: "receiving_account" };

    const step = orderNextStep(input({ shipments: [held] }));

    expect(step.detail).toMatch(/^Você ainda não precisa pagar/);
    expect(step.action).toBeNull();
  });

  it("puts a payment the supplier waits for before any other parcel", () => {
    const unpaid: NextStepShipment = { ...parcel, id: "shipment-2", preparationHold: "payment" };
    const shipped: NextStepShipment = { ...parcel, status: "shipped" };

    const step = orderNextStep(input({ shipments: [shipped, unpaid] }));

    expect(step.title).toBe("Falta pagar o fornecedor");
    expect(step.action).toEqual({ kind: "pay", shipmentId: "shipment-2" });
  });

  it.each([
    { status: "shipped", place: "está a caminho do comprador" },
    { status: "delivered", place: "já foi entregue" },
  ] as const)("asks to pay the supplier of a $status parcel never paid", ({ status, place }) => {
    const step = orderNextStep(
      input({ orderStatus: status, shipments: [{ ...parcel, status, paymentDue: true }] }),
    );

    expect(step).toMatchObject({
      tone: "action",
      title: "Falta pagar o fornecedor",
      action: { kind: "pay", shipmentId: "shipment-1" },
    });
    expect(step.detail).toContain(place);
    expect(step.detail).toContain("BH Beauty ainda não recebeu");
  });

  it("follows the parcel furthest behind when there are several", () => {
    const delivered: NextStepShipment = { ...parcel, id: "a", status: "delivered" };
    const picking: NextStepShipment = { ...parcel, id: "b", status: "picking" };

    const step = orderNextStep(input({ orderStatus: "shipped", shipments: [delivered, picking] }));

    expect(step.title).toBe("BH Beauty está preparando");
  });

  it("offers to send again a parcel the supplier cancelled on a paid order", () => {
    const cancelled: NextStepShipment = { ...parcel, status: "cancelled" };

    const step = orderNextStep(input({ shipments: [cancelled] }));

    expect(step.action).toEqual({ kind: "reforward", shipmentId: "shipment-1" });
    expect(step.tone).toBe("problem");
  });

  it("asks to cancel the sale, not to send again, once lateness gave the money back", () => {
    const cancelled: NextStepShipment = {
      ...parcel,
      status: "cancelled",
      events: [{ note: LATE_CANCEL_NOTE, createdAt: NOW }],
    };

    const step = orderNextStep(input({ shipments: [cancelled] }));

    expect(step.action).toBeNull();
    expect(step.detail).toContain("cancele a venda no canal");
  });

  it("reads a delivered order as done", () => {
    const delivered: NextStepShipment = { ...parcel, status: "delivered" };

    const step = orderNextStep(input({ orderStatus: "delivered", shipments: [delivered] }));

    expect(step).toMatchObject({ title: "Entregue ao comprador", tone: "done", action: null });
  });

  it("puts the supplier's out-of-stock mark at the top with what to do", () => {
    const accepted: NextStepShipment = {
      ...parcel,
      status: "accepted",
      events: [markedOutOfStock],
      outOfStockCancelAt: new Date("2026-11-25T15:00:00Z"),
    };

    const step = orderNextStep(input({ shipments: [accepted] }));

    expect(step.tone).toBe("problem");
    expect(step.title).toBe("Sem estoque no fornecedor");
    expect(step.detail).toMatch(/^BH Beauty avisou que não tem o item agora\. Espere:/);
    expect(step.detail).toMatch(
      /Se não chegar até .+, cancelamos o envio, o valor pago ao fornecedor volta para você e você só precisa cancelar a venda no Mercado Livre\.$/,
    );
  });

  it("names Shopee as where to cancel an out-of-stock Shopee sale", () => {
    const accepted: NextStepShipment = {
      ...parcel,
      status: "accepted",
      events: [markedOutOfStock],
      outOfStockCancelAt: new Date("2026-11-25T15:00:00Z"),
    };

    const step = orderNextStep(input({ marketplace: "shopee", shipments: [accepted] }));

    expect(step.detail).toMatch(/cancelar a venda na Shopee\.$/);
  });

  it("points to the supplier chat when no cancellation is scheduled", () => {
    const accepted: NextStepShipment = {
      ...parcel,
      status: "accepted",
      events: [markedOutOfStock],
    };

    const step = orderNextStep(input({ shipments: [accepted] }));

    expect(step.detail).toMatch(/fale com o fornecedor/);
    expect(step.detail).not.toContain("cancelamos");
  });

  it("goes back to preparing once the supplier says the item arrived", () => {
    const arrived = { note: "O item chegou: o fornecedor tem o item para enviar.", createdAt: NOW };
    const accepted: NextStepShipment = {
      ...parcel,
      status: "accepted",
      events: [markedOutOfStock, arrived],
    };

    const step = orderNextStep(input({ shipments: [accepted] }));

    expect(step.title).toBe("BH Beauty está preparando");
  });

  it("tells the reseller to wait before paying a parcel marked out of stock", () => {
    const unpaid: NextStepShipment = {
      ...parcel,
      preparationHold: "payment",
      events: [markedOutOfStock],
    };

    const step = orderNextStep(input({ shipments: [unpaid] }));

    expect(step.title).toBe("Sem estoque no fornecedor");
    expect(step.detail).toContain("antes de pagar");
    expect(step.action).toBeNull();
  });
});

describe("a buyer's request to cancel waiting for Shopee", () => {
  const cancelRequestedAt = new Date("2026-11-23T11:45:00Z");
  const own: NextStepShipment = { ...parcel, catalogKind: "seller" };

  it.each([
    { stage: "not sent yet", shipments: [], says: /antes de enviar ao fornecedor/ },
    { stage: "unpaid", shipments: [{ ...parcel, paymentDue: true }], says: /antes de pagar/ },
    { stage: "with the supplier", shipments: [parcel], says: /já vê o aviso para não postar/ },
    { stage: "own stock", shipments: [own], says: /Não poste o produto/ },
    { stage: "posted", shipments: [{ ...parcel, status: "shipped" as const }], says: /já saiu/ },
  ])("comes before any other step: $stage", ({ shipments, says }) => {
    const step = orderNextStep(input({ cancelRequestedAt, shipments }));

    expect(step.title).toBe("O comprador pediu para cancelar");
    expect(step.detail).toMatch(says);
    expect(step.action).toBeNull();
  });

  it("gives way to the cancelled sale", () => {
    const step = orderNextStep(
      input({ cancelRequestedAt, orderStatus: "cancelled", shipments: [parcel] }),
    );

    expect(step.title).toBe("Venda cancelada");
  });
});
