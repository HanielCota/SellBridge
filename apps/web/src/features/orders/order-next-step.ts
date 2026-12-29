import {
  BUYER_CANCEL_REQUEST_HEADING,
  cancelRequestStage,
  RESELLER_CANCEL_REQUEST_MESSAGES,
} from "@sellbridge/shared/buyer-cancel-request";
import { formatCents } from "@sellbridge/shared/money";
import {
  SALE_UNDONE_HEADINGS,
  SALE_UNDONE_NEXT_STEPS,
} from "@sellbridge/shared/notification-events";
import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import {
  isParcelComingBack,
  SUPPLIER_QUEUE_STATUSES,
} from "@sellbridge/shared/supplier-panel-orders";
import type { FulfillmentStatus, OrderStatus } from "@sellbridge/shared/schemas";
import type { ShipmentDelay } from "@sellbridge/shared/shipment-delay";
import { LATE_CANCEL_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { linksProductsOnOrder } from "@/features/fulfillment/forward-blockers";
import {
  canMarkOutOfStock,
  isMarkedOutOfStock,
} from "@/features/supplier-panel/orders/out-of-stock";
import { formatDeadline, formatPostingDeadline, formatSmartDate } from "@/lib/relative-time";

/**
 * What the reseller can do from the next-step card: jump to the forward form or to a payment,
 * or open a conversation with a late supplier.
 */
export type NextStepAction =
  | { kind: "forward"; label: string }
  | { kind: "pay"; shipmentId: string }
  | { kind: "reforward"; shipmentId: string }
  | { kind: "talk_to_supplier" };

/** How the card reads: something to do now, something to wait for, or nothing left. */
export type NextStepTone = "action" | "waiting" | "done" | "problem";

export interface OrderNextStep {
  tone: NextStepTone;
  title: string;
  detail: string | null;
  action: NextStepAction | null;
}

export interface NextStepItem {
  catalogKind: "seller" | "supplier" | null;
  supplierId: string | null;
  supplierName: string | null;
  quantity: number;
  unitCostCents: number;
}

export interface NextStepShipment {
  id: string;
  status: FulfillmentStatus;
  catalogKind: "seller" | "supplier";
  supplierName: string;
  preparationHold: PreparationHold | null;
  /** The reseller can pay the supplier now and has not (`supplierPaymentDue` on the server). */
  paymentDue: boolean;
  forwardedAt: Date | null;
  acceptBy: Date | null;
  dispatchBy: Date | null;
  /** The parcel's history: the supplier's "Sem estoque" mark lives there. */
  events: readonly { note: string; createdAt: Date }[];
  /** When SellBridge cancels the parcel if it stays out of stock; null while unpaid. */
  outOfStockCancelAt: Date | null;
  /** What is late about the parcel, as every screen counts it (`shipmentDelay`). */
  delay: ShipmentDelay | null;
}

export interface NextStepInput {
  orderStatus: OrderStatus;
  /** Since when the buyer's request to cancel waits for the marketplace; null without one. */
  cancelRequestedAt: Date | null;
  marketplace: string | null;
  items: readonly NextStepItem[];
  shipments: readonly NextStepShipment[];
  /** What the reseller will pay the suppliers, from `supplierCostCents` on the server. */
  supplierPayCents: number;
  now: Date;
}

/** Each supplier's parcel cost: its items' stored cost times their quantity. */
function supplierParcelCents(items: readonly NextStepItem[]): Map<string, number> {
  const parcels = new Map<string, number>();
  for (const item of items) {
    if (item.catalogKind !== "supplier" || item.supplierId === null) {
      continue;
    }
    const sum = parcels.get(item.supplierId) ?? 0;
    parcels.set(item.supplierId, sum + item.unitCostCents * item.quantity);
  }
  return parcels;
}

/**
 * What the reseller will pay the suppliers once the order is sent: each supplier's parcel at the
 * price the reseller sees (`priceOf`, the payment fee inside), as the payment card asks it.
 */
export function supplierCostCents(
  items: readonly NextStepItem[],
  priceOf: (supplierId: string, costCents: number) => number,
): number {
  let total = 0;
  for (const [supplierId, costCents] of supplierParcelCents(items)) {
    total += priceOf(supplierId, costCents);
  }
  return total;
}

function supplierNamesOf(items: readonly NextStepItem[]): string[] {
  const names = new Set<string>();
  for (const item of items) {
    if (item.catalogKind === "supplier" && item.supplierName !== null) {
      names.add(item.supplierName);
    }
  }
  return [...names];
}

/** "Depois você paga R$ 21,16 ao fornecedor…"; null when there is no supplier cost to tell. */
export function payLaterSentence(items: readonly NextStepItem[], cents: number): string | null {
  if (cents <= 0) {
    return null;
  }
  const whom = supplierNamesOf(items).length > 1 ? "aos fornecedores" : "ao fornecedor";
  return `Depois você paga ${formatCents(cents)} ${whom}, no cartão de crédito ou no Pix, aqui no pedido.`;
}

/** A marketplace item no one tied to a catalog product yet: no supplier sends it. */
function isUnlinked(item: NextStepItem): boolean {
  return item.catalogKind !== "seller" && item.supplierId === null;
}

/**
 * Only Shopee and Mercado Livre items can be tied to a product on the order; any other unlinked
 * item (a TikTok ad, a product the supplier deleted) waits for the team.
 */
function unlinkedItemStep(canLink: boolean): OrderNextStep {
  if (canLink) {
    return {
      tone: "action",
      title: "Falta ligar o produto ao fornecedor",
      detail: "Escolha no catálogo o produto vendido. Depois é só mandar o pedido ao fornecedor.",
      action: { kind: "forward", label: "Ligar o produto" },
    };
  }
  return {
    tone: "problem",
    title: "Produto sem fornecedor",
    detail:
      "Um produto deste pedido não está ligado a um fornecedor do SellBridge. Veja o motivo no envio e fale com o suporte.",
    action: { kind: "forward", label: "Ver o motivo" },
  };
}

function beforeForwarding(input: NextStepInput): OrderNextStep {
  if (input.items.some(isUnlinked)) {
    return unlinkedItemStep(linksProductsOnOrder(input.marketplace));
  }
  const hasSupplierItems = input.items.some((item) => item.catalogKind === "supplier");
  if (!hasSupplierItems) {
    return {
      tone: "action",
      title: "Falta preparar o envio",
      detail: "Os produtos são seus: você prepara e envia.",
      action: { kind: "forward", label: "Preparar o envio" },
    };
  }
  return {
    tone: "action",
    title: "Falta enviar ao fornecedor",
    detail: payLaterSentence(input.items, input.supplierPayCents),
    action: { kind: "forward", label: "Enviar ao fornecedor" },
  };
}

const STAGE_ORDER: readonly FulfillmentStatus[] = [
  "cancelled",
  "not_delivered",
  "forwarded",
  "accepted",
  "picking",
  "ready",
  "shipped",
  "delivered",
  "returned",
];

/** The parcel furthest behind: the one the order is waiting on. */
function slowestShipment(shipments: readonly NextStepShipment[]): NextStepShipment | undefined {
  return shipments.toSorted(
    (left, right) => STAGE_ORDER.indexOf(left.status) - STAGE_ORDER.indexOf(right.status),
  )[0];
}

function whoseParcel(shipment: NextStepShipment): string {
  return shipment.catalogKind === "seller" ? "seu envio" : shipment.supplierName;
}

function waitingForSupplier(shipment: NextStepShipment, now: Date): OrderNextStep {
  if (shipment.preparationHold === "receiving_account") {
    return {
      tone: "waiting",
      title: "Esperando o fornecedor cadastrar onde recebe",
      detail: `Você ainda não precisa pagar. O pedido segue quando a conta de ${shipment.supplierName} for aprovada.`,
      action: null,
    };
  }
  const sentAt =
    shipment.forwardedAt === null ? "" : ` · ${formatSmartDate(shipment.forwardedAt, now)}`;
  const until = shipment.acceptBy === null ? "" : ` até ${formatDeadline(shipment.acceptBy, now)}`;
  return {
    tone: "waiting",
    title: `Enviado ao fornecedor${sentAt}`,
    detail: `Esperando ${shipment.supplierName} aceitar${until}.`,
    action: null,
  };
}

/** Cancelled for lateness: the money is going back, so the parcel cannot be sent again. */
const LATE_CANCELLED_STEP: OrderNextStep = {
  tone: "problem",
  title: "O fornecedor não enviou no prazo",
  detail:
    "Cancelamos o envio e o valor que você pagou ao fornecedor volta para você. Agora cancele a venda no canal onde ela foi feita.",
  action: null,
};

function parcelStep(
  shipment: NextStepShipment,
  orderStatus: OrderStatus,
  now: Date,
): OrderNextStep {
  const status = shipment.status;
  const wasLate = shipment.events.some((event) => event.note === LATE_CANCEL_NOTE);
  if (status === "cancelled" && orderStatus === "paid" && wasLate) {
    return LATE_CANCELLED_STEP;
  }
  if (status === "cancelled") {
    return {
      tone: "problem",
      title: "O envio foi cancelado",
      detail:
        orderStatus === "paid"
          ? `Reencaminhe o pedido para ${whoseParcel(shipment)} no bloco Envio.`
          : null,
      action: orderStatus === "paid" ? { kind: "reforward", shipmentId: shipment.id } : null,
    };
  }
  if (status === "not_delivered") {
    return {
      tone: "problem",
      title: "Problema na entrega",
      detail: "Veja o que aconteceu no bloco Envio e fale com o fornecedor ou com a equipe.",
      action: null,
    };
  }
  if (status === "forwarded" && shipment.catalogKind === "supplier") {
    return waitingForSupplier(shipment, now);
  }
  if (status === "shipped") {
    return { tone: "waiting", title: "A caminho do comprador", detail: null, action: null };
  }
  if (status === "delivered") {
    return { tone: "done", title: "Entregue ao comprador", detail: null, action: null };
  }
  if (status === "returned") {
    return { tone: "done", title: "Pedido devolvido", detail: null, action: null };
  }
  if (shipment.catalogKind === "seller") {
    return {
      tone: "action",
      title: "Falta preparar seu envio",
      detail: "Avance cada etapa no bloco Envio.",
      action: null,
    };
  }
  const until =
    shipment.dispatchBy === null
      ? ""
      : ` Postagem até ${formatPostingDeadline(shipment.dispatchBy, now)}.`;
  return {
    tone: "waiting",
    title: `${shipment.supplierName} está preparando`,
    detail: `Nada a fazer agora.${until}`,
    action: null,
  };
}

/** "no Mercado Livre", "na Shopee": where the reseller cancels the sale, as the sentence reads it. */
const SALE_PLACES: ReadonlyMap<string, string> = new Map([
  ["mercado_livre", "no Mercado Livre"],
  ["shopee", "na Shopee"],
  ["tiktok_shop", "no TikTok Shop"],
]);

/** " na Shopee", with its leading space; empty for a channel with no such place. */
export function salePlace(marketplace: string | null): string {
  const place = marketplace === null ? undefined : SALE_PLACES.get(marketplace);
  return place === undefined ? "" : ` ${place}`;
}

/**
 * The supplier said it has no item for a parcel still in its hands: the reseller reads why and
 * what happens next at the top, before a payment or a wait (Guilherme, 08/12/2026).
 */
function outOfStock(input: NextStepInput): OrderNextStep | null {
  const marked = input.shipments.find(
    (shipment) => canMarkOutOfStock(shipment.status) && isMarkedOutOfStock(shipment.events),
  );
  if (marked === undefined) {
    return null;
  }
  const reason = `${marked.supplierName} avisou que não tem o item agora.`;
  if (marked.preparationHold === "payment") {
    return {
      tone: "problem",
      title: "Sem estoque no fornecedor",
      detail: `${reason} Espere o item chegar antes de pagar: avisamos você quando ele chegar.`,
      action: null,
    };
  }
  const wait = `${reason} Espere: quando o item chegar, o pedido segue sozinho.`;
  if (marked.outOfStockCancelAt === null) {
    return {
      tone: "problem",
      title: "Sem estoque no fornecedor",
      detail: `${wait} Se demorar, fale com o fornecedor pelo botão "Falar com o fornecedor".`,
      action: null,
    };
  }
  const cancelAt = formatDeadline(marked.outOfStockCancelAt, input.now);
  return {
    tone: "problem",
    title: "Sem estoque no fornecedor",
    detail: `${wait} Se não chegar até ${cancelAt}, cancelamos o envio, o valor pago ao fornecedor volta para você e você só precisa cancelar a venda${salePlace(input.marketplace)}.`,
    action: null,
  };
}

const SUPPLIER_LATE_TITLES: Partial<Record<ShipmentDelay, string>> = {
  accept_overdue: "Aceite atrasado",
  dispatch_overdue: "Despacho atrasado",
};

function missedDeadline(shipment: NextStepShipment, now: Date): string {
  if (shipment.delay === "accept_overdue") {
    return shipment.acceptBy === null
      ? ""
      : ` O prazo para aceitar era ${formatDeadline(shipment.acceptBy, now)}.`;
  }
  return shipment.dispatchBy === null
    ? ""
    : ` O prazo para postar era ${formatPostingDeadline(shipment.dispatchBy, now)}.`;
}

/** A supplier past its accept or dispatch time: the reseller asks it, instead of waiting. */
function supplierLate(shipments: readonly NextStepShipment[], now: Date): OrderNextStep | null {
  for (const shipment of shipments) {
    const title = shipment.delay === null ? undefined : SUPPLIER_LATE_TITLES[shipment.delay];
    if (title === undefined || shipment.catalogKind !== "supplier") {
      continue;
    }
    const missed = missedDeadline(shipment, now);
    return {
      tone: "problem",
      title,
      detail: `${shipment.supplierName} passou do prazo.${missed} Fale com o fornecedor para saber quando o pacote sai.`,
      action: { kind: "talk_to_supplier" },
    };
  }
  return null;
}

/** A parcel only moves after the reseller pays it: that comes before any waiting. */
function paymentBeforePreparing(input: NextStepInput): OrderNextStep | null {
  const unpaid = input.shipments.find((shipment) => shipment.preparationHold === "payment");
  if (unpaid === undefined) {
    return null;
  }
  return {
    tone: "action",
    title: "Falta pagar o fornecedor",
    detail: `${unpaid.supplierName} só começa a preparar depois do pagamento.`,
    action: { kind: "pay", shipmentId: unpaid.id },
  };
}

/** Where the unpaid parcel is, so the reseller knows what the payment is for. */
function unpaidParcelDetail(shipment: NextStepShipment): string {
  if (shipment.status === "delivered") {
    return `O pacote já foi entregue, e ${shipment.supplierName} ainda não recebeu por ele.`;
  }
  if (shipment.status === "shipped") {
    return `O pacote está a caminho do comprador, e ${shipment.supplierName} ainda não recebeu por ele.`;
  }
  return `O pedido já está com ${shipment.supplierName}. Você já pode pagar.`;
}

/**
 * A parcel the supplier prepares or ships without waiting for the payment is still owed. Asked
 * only when nothing more urgent waits for the reseller (a cancelled parcel, its own packing).
 */
function paymentStillDue(shipments: readonly NextStepShipment[]): OrderNextStep | null {
  const unpaid = shipments.find((shipment) => shipment.paymentDue);
  if (unpaid === undefined) {
    return null;
  }
  return {
    tone: "action",
    title: "Falta pagar o fornecedor",
    detail: unpaidParcelDetail(unpaid),
    action: { kind: "pay", shipmentId: unpaid.id },
  };
}

/** The sale was returned or cancelled after a parcel left: it goes back to the supplier. */
function saleUndoneStep(input: NextStepInput): OrderNextStep | null {
  const { orderStatus } = input;
  if (orderStatus !== "returned" && orderStatus !== "cancelled") {
    return null;
  }
  // The reseller's own stock comes back to her: only a supplier's parcel goes back to the supplier.
  const comingBack = input.shipments.some(
    (shipment) =>
      shipment.catalogKind === "supplier" && isParcelComingBack(orderStatus, shipment.status),
  );
  if (comingBack) {
    return {
      tone: "waiting",
      title: SALE_UNDONE_HEADINGS[orderStatus],
      detail: SALE_UNDONE_NEXT_STEPS.reseller,
      action: null,
    };
  }
  return null;
}

/** The buyer asked to cancel and Shopee has not decided: nothing on the order should move. */
function buyerAskedToCancel(input: NextStepInput): OrderNextStep | null {
  const undone = input.orderStatus === "cancelled" || input.orderStatus === "returned";
  if (input.cancelRequestedAt === null || undone) {
    return null;
  }
  const stage = cancelRequestStage({
    orderStatus: input.orderStatus,
    ownItemsOnly: input.items.every((item) => item.catalogKind === "seller"),
    parcels: input.shipments
      .filter((shipment) => shipment.status !== "cancelled")
      .map((shipment) => ({
        catalogKind: shipment.catalogKind,
        waitingToShip: SUPPLIER_QUEUE_STATUSES.some((status) => status === shipment.status),
        paymentDue: shipment.paymentDue,
      })),
  });
  return {
    tone: "problem",
    title: BUYER_CANCEL_REQUEST_HEADING,
    detail: RESELLER_CANCEL_REQUEST_MESSAGES[stage],
    action: null,
  };
}

/** An order never sent to a supplier here: still to forward, closed, or shipped elsewhere. */
function withoutShipments(input: NextStepInput): OrderNextStep {
  if (input.orderStatus === "cancelled") {
    return {
      tone: "done",
      title: "Venda cancelada",
      detail: "Não há nada a enviar.",
      action: null,
    };
  }
  if (input.orderStatus === "returned") {
    return { tone: "done", title: "Pedido devolvido", detail: null, action: null };
  }
  if (input.orderStatus === "paid") {
    return beforeForwarding(input);
  }
  return {
    tone: "done",
    title: "Enviado fora do SellBridge",
    detail: "Este pedido não passou pelo fornecedor aqui.",
    action: null,
  };
}

/**
 * Where the order stands and what comes next, for the card at the top of the order page: the
 * reseller sees without scrolling whether the order waits for them.
 */
export function orderNextStep(input: NextStepInput): OrderNextStep {
  if (input.orderStatus === "pending") {
    return {
      tone: "waiting",
      title: "Espere o comprador pagar",
      detail: "Quando o pagamento for confirmado, o botão para enviar ao fornecedor aparece aqui.",
      action: null,
    };
  }
  const cancelRequest = buyerAskedToCancel(input);
  if (cancelRequest !== null) {
    return cancelRequest;
  }
  if (input.shipments.length === 0) {
    return withoutShipments(input);
  }
  const undone = saleUndoneStep(input);
  if (undone !== null) {
    return undone;
  }
  if (input.orderStatus === "cancelled") {
    return {
      tone: "done",
      title: "Venda cancelada",
      detail: "Veja no bloco Envio o que acontece com cada pacote.",
      action: null,
    };
  }
  const missingItem = outOfStock(input);
  if (missingItem !== null) {
    return missingItem;
  }
  const payment = paymentBeforePreparing(input);
  if (payment !== null) {
    return payment;
  }
  const late = supplierLate(input.shipments, input.now);
  if (late !== null) {
    return late;
  }
  const slowest = slowestShipment(input.shipments);
  if (slowest === undefined) {
    throw new Error(`Order with ${input.shipments.length} shipments has no slowest one`);
  }
  const step = parcelStep(slowest, input.orderStatus, input.now);
  if (step.tone === "problem" || step.tone === "action") {
    return step;
  }
  return paymentStillDue(input.shipments) ?? step;
}
