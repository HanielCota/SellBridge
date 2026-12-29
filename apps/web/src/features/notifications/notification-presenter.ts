import type {
  ListingLossEvent,
  NotificationEvent,
  NotificationKind,
  SaleProduct,
  SetupReminderEvent,
  StoreProblemEvent,
  StorePickupAddressEvent,
} from "@sellbridge/database/repositories";
import {
  BUYER_CANCEL_REQUEST_HEADING,
  RESELLER_CANCEL_REQUEST_MESSAGES,
  SUPPLIER_CANCEL_REFUSED_HEADING,
  SUPPLIER_CANCEL_REFUSED_MESSAGE,
  SUPPLIER_CANCEL_REQUEST_HEADING,
} from "@sellbridge/shared/buyer-cancel-request";
import { unavailableBellLine } from "@sellbridge/shared/catalog-availability";
import { formatCents } from "@sellbridge/shared/money";
import { SALE_UNDONE_HEADINGS } from "@sellbridge/shared/notification-events";
import {
  LATE_CANCEL_NOTE,
  OUT_OF_STOCK_CANCEL_NOTE,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { formatClaimDate } from "@/features/marketplace-claims/claim-view";
import type { NotificationFeed } from "./notification-feed";
import { SETUP_REMINDER_PATHS } from "./setup-reminders";

export type { NotificationKind };

/** One row of the notification bell. */
export interface AppNotification {
  /** Stable per event, so the list keys do not shuffle between polls. */
  id: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  at: Date;
  /** Where the notification leads. */
  href: string;
  /** What a sale sold, shown as its picture; only sales carry it. */
  product?: SaleProduct | null;
}

export interface PresentedNotifications {
  items: AppNotification[];
  unread: number;
  seenAt: Date | null;
}

type OrderProblemEvent = Extract<
  NotificationEvent,
  { kind: "stock_shortage" | "shipment_cancelled" }
>;

/** An order waiting on the reseller: what went wrong and what to do, on the order's page. */
function orderProblem(
  event: OrderProblemEvent,
): Pick<AppNotification, "id" | "title" | "detail" | "href"> {
  if (event.kind === "stock_shortage") {
    return {
      id: `shortage:${event.entityId}`,
      title: `Falta estoque para o pedido #${event.externalOrderId}`,
      detail: `O fornecedor está sem unidades de ${event.productTitle}. Acompanhe a situação pelo pedido.`,
      href: `/pedidos/${event.entityId}`,
    };
  }
  if (event.reason === OUT_OF_STOCK_CANCEL_NOTE) {
    return {
      id: `shipment-cancelled:${event.shipmentId}`,
      title: `Envio cancelado por falta de estoque no pedido #${event.externalOrderId}`,
      detail:
        "Cancele a venda no marketplace e acompanhe a devolução do valor pago ao fornecedor pelo pedido.",
      href: `/pedidos/${event.entityId}`,
    };
  }
  if (event.reason === LATE_CANCEL_NOTE) {
    return {
      id: `shipment-cancelled:${event.shipmentId}`,
      title: `Envio cancelado: o prazo passou no pedido #${event.externalOrderId}`,
      detail:
        "Cancele a venda no marketplace e acompanhe a devolução do valor pago ao fornecedor pelo pedido.",
      href: `/pedidos/${event.entityId}`,
    };
  }
  return {
    id: `shipment-cancelled:${event.shipmentId}`,
    title: `${event.supplierName} cancelou o envio do pedido #${event.externalOrderId}`,
    detail: `Motivo: ${event.reason.replace(/\.$/, "")}. Reencaminhe ao fornecedor ou cancele a venda.`,
    href: `/pedidos/${event.entityId}`,
  };
}

/** What is late about a parcel, and the reseller's next step. */
const LATE_COPY: Record<
  Extract<NotificationEvent, { kind: "shipment_late" }>["delay"],
  { title: string; detail: (supplierName: string) => string }
> = {
  accept_overdue: {
    title: "Aceite atrasado no pedido",
    detail: (supplierName) => `${supplierName} ainda não aceitou o pedido. Fale com o fornecedor.`,
  },
  dispatch_overdue: {
    title: "Despacho atrasado no pedido",
    detail: (supplierName) =>
      `${supplierName} passou do prazo para despachar. Fale com o fornecedor.`,
  },
  delivery_overdue: {
    title: "Entrega atrasada no pedido",
    detail: (supplierName) =>
      `Passou da data prevista e o pacote de ${supplierName} não foi entregue. Confira o rastreio.`,
  },
  awaiting_confirmation: {
    title: "Confirme a entrega do pedido",
    detail: (supplierName) =>
      `O pacote de ${supplierName} foi enviado há mais de 7 dias. Se chegou, marque como entregue.`,
  },
};

/** The supplier's side: its own missed time, and the tab that lists late parcels. */
const SUPPLIER_LATE_COPY: Partial<
  Record<
    Extract<NotificationEvent, { kind: "shipment_late" }>["delay"],
    { title: string; detail: string }
  >
> = {
  accept_overdue: {
    title: "Aceite atrasado no pedido",
    detail: "Passou do prazo para aceitar. Aceite agora ou avise o revendedor pelo pedido.",
  },
  dispatch_overdue: {
    title: "Despacho atrasado no pedido",
    detail: "Passou do prazo para postar. Poste hoje ou avise o revendedor pelo pedido.",
  },
};

/** A parcel late to leave, to arrive or to be confirmed, on the order's page. */
function shipmentLate(
  event: Extract<NotificationEvent, { kind: "shipment_late" }>,
): Pick<AppNotification, "id" | "title" | "detail" | "href"> {
  const supplierCopy = SUPPLIER_LATE_COPY[event.delay];
  if (event.reader === "supplier" && supplierCopy !== undefined) {
    const search = new URLSearchParams({ tab: "problem", query: event.externalOrderId });
    return {
      id: `shipment-late:${event.shipmentId}:${event.delay}:supplier`,
      title: `${supplierCopy.title} #${event.externalOrderId}`,
      detail: supplierCopy.detail,
      href: `/fornecedor/painel/pedidos?${search.toString()}`,
    };
  }
  const copy = LATE_COPY[event.delay];
  return {
    id: `shipment-late:${event.shipmentId}:${event.delay}`,
    title: `${copy.title} #${event.externalOrderId}`,
    detail: copy.detail(event.supplierName),
    href: `/pedidos/${event.entityId}`,
  };
}

/** A listing the supplier keeps off: paused by the deactivation of the product or supplier. */
function listingUnavailable(
  event: Extract<NotificationEvent, { kind: "listing_unavailable" }>,
): Pick<AppNotification, "id" | "title" | "detail" | "href"> {
  return {
    id: `unavailable:${event.entityId}`,
    title: `Anúncio pausado: ${event.listingTitle}`,
    detail: unavailableBellLine(event.reason),
    href: `/publicacoes?query=${encodeURIComponent(event.listingTitle)}`,
  };
}

/**
 * A message in an order's messages, one entry per order: the supplier's opens the store's order
 * page; the store's opens the supplier's Pedidos on that order, where opening it clears the entry.
 */
function orderMessage(event: Extract<NotificationEvent, { kind: "order_message" }>) {
  if (event.from === "reseller") {
    const search = new URLSearchParams({ tab: event.supplierTab, query: event.externalOrderId });
    return {
      id: `store-message:${event.entityId}:${event.at.getTime()}`,
      title: "Nova mensagem da loja",
      detail: `Pedido ${event.externalOrderId} · ${event.storeName}`,
      href: `/fornecedor/painel/pedidos?${search.toString()}`,
    };
  }
  return {
    id: `order-message:${event.entityId}:${event.at.getTime()}`,
    title: "Nova mensagem do fornecedor",
    detail: `Pedido ${event.externalOrderId} · ${event.supplierName}`,
    href: `/pedidos/${event.entityId}`,
  };
}

/** A buyer asked on a publication and waits; it stays until answered. */
function buyerQuestion(event: Extract<NotificationEvent, { kind: "buyer_question" }>) {
  return {
    id: `buyer-question:${event.entityId}`,
    title: `Pergunta nova: ${event.listingTitle}`,
    detail: event.text === "" ? "Responda para não perder a venda." : `“${event.text}”`,
    href: "/perguntas",
  };
}

/** A new message between store and supplier, worded for whoever reads it. */
function supplierConversation(
  event: Extract<NotificationEvent, { kind: "supplier_conversation" }>,
) {
  const store = event.storeName ?? "Loja";
  return {
    id: `conversation:${event.entityId}:${event.at.getTime()}`,
    title: event.from === "supplier" ? "O fornecedor respondeu" : "Mensagem de um revendedor",
    detail: `${event.subject} · ${store}`,
    href: `/suporte/conversas/${event.entityId}`,
  };
}

/** Deliveries the reseller has not reviewed yet, as one entry. */
function reviewPending(event: Extract<NotificationEvent, { kind: "review_pending" }>) {
  return {
    id: `reviews:${event.pending}:${event.at.getTime()}`,
    title:
      event.pending === 1
        ? "1 pedido esperando sua avaliação"
        : `${event.pending} pedidos esperando sua avaliação`,
    detail: "Avalie os fornecedores para formar a nota deles.",
    href: "/pedidos?view=reviews&review=pending",
  };
}

/** For the supplier: a parcel's note stopped, fixed from the orders with a problem. */
function invoiceStopped(event: Extract<NotificationEvent, { kind: "invoice_stopped" }>) {
  return {
    id: `invoice-stopped:${event.entityId}`,
    title: `Nota fiscal com problema no pedido #${event.externalOrderId}`,
    detail: "A nota não saiu. Abra o pedido para ver o que corrigir.",
    href: "/fornecedor/painel/pedidos?tab=problem",
  };
}

/** For the reseller: the supplier issued a parcel's note; its files are on the order. */
function invoiceIssued(event: Extract<NotificationEvent, { kind: "invoice_issued" }>) {
  const number = event.invoiceNumber === null ? "" : ` nº ${event.invoiceNumber}`;
  return {
    id: `invoice-issued:${event.invoiceId}`,
    title: `Nota fiscal${number} emitida no pedido #${event.externalOrderId}`,
    detail: `${event.supplierName} emitiu a nota. Baixe o XML e o DANFE no pedido.`,
    href: `/pedidos/${event.entityId}`,
  };
}

function orderDelivered(event: Extract<NotificationEvent, { kind: "order_delivered" }>) {
  return {
    id: `delivered:${event.entityId}`,
    title: `Pedido #${event.externalOrderId} entregue`,
    detail: "O comprador recebeu. Avalie o fornecedor no pedido.",
    href: `/pedidos/${event.entityId}`,
  };
}

/** Parcels sent or delivered and not paid: one entry, however many there are. */
function supplierPaymentDue(event: Extract<NotificationEvent, { kind: "supplier_payment_due" }>) {
  const id = `payment-due:${event.at.getTime()}`;
  if (event.parcels === 1) {
    return {
      id,
      title: "Falta pagar o fornecedor",
      detail: `Pedido #${event.externalOrderId}: ${event.supplierName} ainda não recebeu por este pacote.`,
      href: `/pedidos/${event.entityId}`,
    };
  }
  return {
    id,
    title: `Falta pagar o fornecedor em ${event.parcels} pacotes`,
    detail: "Os pacotes já saíram, e os fornecedores ainda não receberam por eles.",
    href: "/pedidos?view=operations&stage=payment_due",
  };
}

/** The supplier missed the deadline: the parcel is cancelled and must not be posted anymore. */
function parcelLateCancelled(event: Extract<NotificationEvent, { kind: "parcel_late_cancelled" }>) {
  const search = new URLSearchParams({ tab: "closed", query: event.externalOrderId });
  return {
    id: `late-cancelled:${event.entityId}`,
    title: `Não envie o pedido #${event.externalOrderId}`,
    detail: "O prazo passou, então cancelamos o envio e o pagamento volta para o revendedor.",
    href: `/fornecedor/painel/pedidos?${search.toString()}`,
  };
}

/** A sale undone after its parcel left: the reseller has nothing to do, the supplier checks it. */
function saleUndone(event: Extract<NotificationEvent, { kind: "sale_undone" }>) {
  if (event.viewer === "supplier") {
    const search = new URLSearchParams({
      tab: event.supplierTab ?? "shipped",
      query: event.externalOrderId,
    });
    return {
      id: `coming-back:${event.entityId}`,
      title: `Pedido #${event.externalOrderId} volta para você`,
      detail: `${SALE_UNDONE_HEADINGS[event.undo]}. Confira o produto quando chegar.`,
      href: `/fornecedor/painel/pedidos?${search.toString()}`,
    };
  }
  return {
    id: `undone:${event.entityId}`,
    title: `${SALE_UNDONE_HEADINGS[event.undo]}: pedido #${event.externalOrderId}`,
    detail: "O produto volta para o fornecedor. Você não precisa fazer nada.",
    href: `/pedidos/${event.entityId}`,
  };
}

/** The buyer asked to cancel: the supplier must not post, the reseller follows it on Shopee. */
function cancelRequested(event: Extract<NotificationEvent, { kind: "cancel_requested" }>) {
  // A second request on the same order is news again.
  const id = `cancel-requested:${event.entityId}:${event.at.getTime()}`;
  if (event.viewer === "supplier") {
    const search = new URLSearchParams({ tab: "problem", query: event.externalOrderId });
    return {
      id,
      title: SUPPLIER_CANCEL_REQUEST_HEADING,
      detail: `Pedido #${event.externalOrderId}. Guarde o produto separado até a Shopee decidir.`,
      href: `/fornecedor/painel/pedidos?${search.toString()}`,
    };
  }
  return {
    id,
    title: `${BUYER_CANCEL_REQUEST_HEADING}: pedido #${event.externalOrderId}`,
    detail: RESELLER_CANCEL_REQUEST_MESSAGES[event.stage],
    href: `/pedidos/${event.entityId}`,
  };
}

/** The marketplace kept the sale: whoever was holding the parcel may post it. */
function cancelRefused(event: Extract<NotificationEvent, { kind: "cancel_refused" }>) {
  const id = `cancel-refused:${event.entityId}:${event.at.getTime()}`;
  if (event.viewer === "reseller") {
    return {
      id,
      title: SUPPLIER_CANCEL_REFUSED_HEADING,
      detail: `Pedido #${event.externalOrderId}. A Shopee não cancelou a venda.`,
      href: `/pedidos/${event.entityId}`,
    };
  }
  const search = new URLSearchParams({ query: event.externalOrderId });
  return {
    id,
    title: SUPPLIER_CANCEL_REFUSED_HEADING,
    detail: `Pedido #${event.externalOrderId}. ${SUPPLIER_CANCEL_REFUSED_MESSAGE}`,
    href: `/fornecedor/painel/pedidos?${search.toString()}`,
  };
}

/**
 * A buyer's claim still open: the reseller is told what to do and until when; the supplier
 * only follows it, from its own orders.
 */
function marketplaceClaim(event: Extract<NotificationEvent, { kind: "marketplace_claim" }>) {
  const mediation = event.stage === "dispute";
  const title = mediation
    ? `Reclamação do pedido #${event.externalOrderId} em mediação do Mercado Livre`
    : `Reclamação aberta no pedido #${event.externalOrderId}`;
  if (event.reader === "supplier") {
    const search = new URLSearchParams({ tab: event.supplierTab, query: event.externalOrderId });
    return {
      id: `claim:${event.claimId}:${event.stage}`,
      title,
      detail: "O revendedor responde ao comprador. Veja o motivo no pedido.",
      href: `/fornecedor/painel/pedidos?${search.toString()}`,
    };
  }
  const deadline = event.actionDueAt === null ? "" : ` até ${formatClaimDate(event.actionDueAt)}`;
  const detail =
    event.actionResponsible === "seller"
      ? `Responda no Mercado Livre${deadline}.`
      : "Acompanhe no pedido o que falta e quem precisa agir.";
  return {
    id: `claim:${event.claimId}:${event.stage}`,
    title,
    detail,
    href: `/pedidos/${event.entityId}`,
  };
}

/** Lost access stops the store; a supplier's purchase address only holds new products. */
/** Shown for every store whose last check found the address missing, moved or not. */
function storePickupAddress(event: StorePickupAddressEvent) {
  return {
    id: `store-pickup:${event.entityId}`,
    title:
      event.marketplace === "shopee"
        ? `${event.storeName}: falta o endereço do fornecedor na Shopee`
        : `${event.storeName}: confira o endereço de coleta no Mercado Livre`,
    detail:
      event.marketplace === "shopee"
        ? "As etiquetas desta loja não saem até o endereço do fornecedor estar cadastrado."
        : "O endereço do fornecedor ainda não está nesta conta. Veja o que fazer em Lojas.",
    href: "/lojas",
  };
}

function storeProblem(event: StoreProblemEvent) {
  if (event.problem === "buyer_address") {
    return {
      id: `store-address:${event.entityId}:${event.at.getTime()}`,
      title: `${event.storeName}: compras indo para o fornecedor`,
      detail: "Troque o endereço de compra no Mercado Livre para voltar a publicar.",
      href: "/lojas",
    };
  }
  return {
    id: `store:${event.entityId}:${event.at.getTime()}`,
    title: `${event.storeName} precisa ser reconectada`,
    detail: "Pedidos e estoque estão parados nesta loja.",
    href: "/lojas",
  };
}

/** Worded where it is computed; the id changes with each reminder moment, so it counts as new. */
function setupReminder(event: SetupReminderEvent) {
  return {
    id: `setup:${event.topic}:${event.at.getTime()}`,
    title: event.title,
    detail: event.detail,
    href: SETUP_REMINDER_PATHS[event.topic],
  };
}

function listingError(event: Extract<NotificationEvent, { kind: "listing_error" }>) {
  return {
    id: `listing:${event.entityId}:${event.at.getTime()}`,
    title: `Publicação recusada: ${event.listingTitle}`,
    detail:
      event.errorReason ??
      "O marketplace recusou sem dizer o motivo. Abra a publicação para tentar de novo.",
    href: "/publicacoes?status=error",
  };
}

function listingLoss(event: ListingLossEvent) {
  return {
    id: `loss:${event.entityId}`,
    title: `Anúncio pausado: ${event.listingTitle}`,
    detail: "O preço de hoje dá prejuízo. Ajuste o preço.",
    href: `/publicacoes?query=${encodeURIComponent(event.listingTitle)}`,
  };
}

/** Worded when the rise was noticed; the prices are changed from the listings. */
function marketplaceFeeRaised(
  event: Extract<NotificationEvent, { kind: "marketplace_fee_raised" }>,
) {
  return {
    id: `fee-raised:${event.entityId}`,
    title: event.title,
    detail: event.detail,
    href: "/publicacoes",
  };
}

function sale(event: Extract<NotificationEvent, { kind: "sale" }>) {
  return {
    id: `sale:${event.entityId}`,
    title: `Nova venda de ${formatCents(event.totalCents)}`,
    // The product says more than the order code; the code is still one click away.
    detail: `${event.product?.title ?? event.externalOrderId} · ${event.storeName}`,
    href: `/financeiro/extrato?query=${encodeURIComponent(event.externalOrderId)}`,
    product: event.product,
  };
}

function supportReply(event: Extract<NotificationEvent, { kind: "support_reply" }>) {
  return {
    id: `ticket:${event.entityId}:${event.at.getTime()}`,
    title: event.fromTeam === true ? "Mensagem da equipe SellBridge" : "O suporte respondeu",
    detail: event.subject,
    href: `/suporte/${event.entityId}`,
  };
}

/** Wording and destination of each kind of event, in the reseller's language. */
export function presentNotification(event: NotificationEvent): AppNotification {
  const base = { kind: event.kind, at: event.at };
  // The switch narrows each kind; what is left after it is a support reply.
  switch (event.kind) {
    case "sale":
      return { ...base, ...sale(event) };
    case "listing_error":
      return { ...base, ...listingError(event) };
    case "store_problem":
      return { ...base, ...storeProblem(event) };
    case "store_pickup_address":
      return { ...base, ...storePickupAddress(event) };
    case "stock_shortage":
    case "shipment_cancelled":
      return { ...base, ...orderProblem(event) };
    case "shipment_late":
      return { ...base, ...shipmentLate(event) };
    case "listing_unavailable":
      return { ...base, ...listingUnavailable(event) };
    case "listing_loss":
      return { ...base, ...listingLoss(event) };
    case "marketplace_fee_raised":
      return { ...base, ...marketplaceFeeRaised(event) };
    case "order_message":
      return { ...base, ...orderMessage(event) };
    case "supplier_conversation":
      return { ...base, ...supplierConversation(event) };
    case "invoice_stopped":
      return { ...base, ...invoiceStopped(event) };
    case "review_pending":
      return { ...base, ...reviewPending(event) };
    case "marketplace_claim":
      return { ...base, ...marketplaceClaim(event) };
    case "buyer_question":
      return { ...base, ...buyerQuestion(event) };
    case "invoice_issued":
      return { ...base, ...invoiceIssued(event) };
    case "order_delivered":
      return { ...base, ...orderDelivered(event) };
    case "sale_undone":
      return { ...base, ...saleUndone(event) };
    case "parcel_late_cancelled":
      return { ...base, ...parcelLateCancelled(event) };
    case "cancel_requested":
      return { ...base, ...cancelRequested(event) };
    case "cancel_refused":
      return { ...base, ...cancelRefused(event) };
    case "supplier_payment_due":
      return { ...base, ...supplierPaymentDue(event) };
    case "setup_reminder":
      return { ...base, ...setupReminder(event) };
  }
  return { ...base, ...supportReply(event) };
}

export function presentNotificationFeed(feed: NotificationFeed): PresentedNotifications {
  return {
    items: feed.events.map((event) => presentNotification(event)),
    unread: feed.unread,
    seenAt: feed.seenAt,
  };
}
