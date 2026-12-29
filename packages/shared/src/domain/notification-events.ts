import {
  SUPPLIER_CANCEL_REFUSED_HEADING,
  SUPPLIER_CANCEL_REFUSED_MESSAGE,
  SUPPLIER_CANCEL_REQUEST_HEADING,
  supplierCancelRequestMessage,
} from "./buyer-cancel-request.ts";
import { FEE_CHANNEL_OWNERS, type FeeChannel } from "./channel-fees.ts";
import { formatCents } from "./money.ts";
import {
  NOTIFICATION_PREVIEW_MAX_LENGTH,
  type NotificationChannelName,
  type NotificationContent,
} from "./notification-content.ts";
import { SHIPMENT_DELAY_LABELS, type ShipmentDelay } from "./shipment-delay.ts";

/** Facts that notify the reseller's workspace (item 25). Stored as text: append, never rename. */
export const NOTIFICATION_EVENTS = [
  "sale_paid",
  "shipment_late",
  "order_delivered",
  "store_expired",
  "listing_failed",
  "support_reply",
  "ticket_created",
  "order_message",
  "supplier_conversation",
  "shipment_problem",
  "invoice_authorized",
  "invoice_attention",
  "marketplace_claim",
  "store_buyer_address",
  "receiving_account_needed",
  "receiving_account_waiting",
  "store_order_message",
  "store_pickup_address",
  "listing_loss_paused",
  "marketplace_fee_raised",
  "supplier_payment_due",
] as const;
export type NotificationEventName = (typeof NOTIFICATION_EVENTS)[number];

export function isNotificationEvent(value: string): value is NotificationEventName {
  return NOTIFICATION_EVENTS.some((event) => event === value);
}

interface EventDefinition {
  /** Who it is for: the reseller's workspace, or the SellBridge support team. */
  audience: "reseller" | "staff";
  label: string;
  description: string;
  /** What each channel does when the person never chose; absent = the channel can't carry it. */
  defaults: Partial<Record<NotificationChannelName, boolean>>;
}

/**
 * Wording on the preferences screen and default channels. Every reseller notice goes to the bell;
 * e-mail is opt-in: off until the person turns it on for that notice (decided on 07/12/2026).
 * Push is listed so the choice is saved, though no push provider is wired yet.
 */
export const NOTIFICATION_EVENT_DEFINITIONS: Record<NotificationEventName, EventDefinition> = {
  sale_paid: {
    audience: "reseller",
    label: "Venda paga",
    description: "Um pedido foi pago e precisa ser encaminhado ao fornecedor.",
    defaults: { in_app: true, email: false, push: true },
  },
  shipment_late: {
    audience: "reseller",
    label: "Envio atrasado",
    description: "Um pacote passou do prazo de despacho ou de entrega.",
    defaults: { in_app: true, email: false, push: true },
  },
  order_delivered: {
    audience: "reseller",
    label: "Pedido entregue",
    description: "O comprador recebeu o pedido. Avalie o fornecedor por ele.",
    defaults: { in_app: true, email: false, push: false },
  },
  store_expired: {
    audience: "reseller",
    label: "Loja desconectada",
    description: "O acesso a uma loja expirou e pedidos e estoque pararam.",
    defaults: { in_app: true, email: false, push: true },
  },
  listing_failed: {
    audience: "reseller",
    label: "Erro de publicação",
    description: "O marketplace recusou um anúncio.",
    defaults: { in_app: true, email: false, push: false },
  },
  support_reply: {
    audience: "reseller",
    label: "Resposta do suporte",
    description: "A equipe respondeu um chamado seu.",
    defaults: { in_app: true, email: false, push: true },
  },
  order_message: {
    audience: "reseller",
    label: "Mensagem do fornecedor",
    description: "O fornecedor escreveu nas mensagens de um pedido.",
    defaults: { in_app: true, email: false, push: true },
  },
  // Both directions: the supplier hears about a reseller's message, the reseller about a reply.
  supplier_conversation: {
    audience: "reseller",
    label: "Conversa entre loja e fornecedor",
    description: "Chegou uma mensagem nova numa conversa entre loja e fornecedor.",
    defaults: { in_app: true, email: false, push: true },
  },
  // Both sides: the reseller answers the buyer, the supplier gets the parcel back or resends it.
  shipment_problem: {
    audience: "reseller",
    label: "Problema na entrega",
    description:
      "A transportadora não conseguiu entregar um pacote ou ele voltou. Para o fornecedor, também a venda cancelada antes do envio.",
    defaults: { in_app: true, email: false, push: true },
  },
  // The XML and DANFE stay on the order's page; an opted-in e-mail also carries them.
  invoice_authorized: {
    audience: "reseller",
    label: "Nota fiscal emitida",
    description: "O fornecedor emitiu a nota fiscal de um pacote. O XML e o DANFE ficam no pedido.",
    defaults: { in_app: true, email: false },
  },
  // For the supplier, in the bell.
  invoice_attention: {
    audience: "reseller",
    label: "Nota fiscal com problema",
    description: "A nota fiscal de um pacote parou e só sai depois que você corrigir.",
    defaults: { in_app: true, email: false },
  },
  // Both sides: the reseller answers the buyer on the marketplace, the supplier may get it back.
  marketplace_claim: {
    audience: "reseller",
    label: "Reclamação no marketplace",
    description: "Um comprador abriu uma reclamação ou devolução, ou ela mudou de etapa.",
    defaults: { in_app: true, email: false, push: true },
  },
  store_buyer_address: {
    audience: "reseller",
    label: "Suas compras indo para o fornecedor",
    description: "As compras pessoais da sua conta do marketplace estão indo para o fornecedor.",
    defaults: { in_app: true, email: false, push: true },
  },
  // For the supplier: a new parcel waits until its receiving account is approved.
  receiving_account_needed: {
    audience: "reseller",
    label: "Pedido esperando sua conta de recebimento",
    description: "Chegou um pedido que só segue depois que você ligar a conta de recebimento.",
    defaults: { in_app: true, email: false, push: true },
  },
  // The team sees it in Problemas; nothing goes out.
  receiving_account_waiting: {
    audience: "staff",
    label: "Pedido parado sem conta de recebimento",
    description: "Um pedido espera o fornecedor ligar a conta de recebimento.",
    defaults: {},
  },
  // For the supplier with a panel: the other direction of `order_message`.
  store_order_message: {
    audience: "reseller",
    label: "Mensagem da loja num pedido",
    description: "Uma loja escreveu nas mensagens de um pedido seu.",
    defaults: { in_app: true, email: false, push: true },
  },
  // The supplier moved and the reseller's store needs its new shipping address.
  store_pickup_address: {
    audience: "reseller",
    label: "Endereço novo do fornecedor",
    description: "O fornecedor mudou de endereço e a loja precisa cadastrar o endereço novo.",
    defaults: { in_app: true, email: false, push: true },
  },
  // The only notice e-mailed without asking: a listing that loses money must not wait for the
  // reseller to open the site (Guilherme, 19/12/2026).
  listing_loss_paused: {
    audience: "reseller",
    label: "Anúncio pausado por prejuízo",
    description:
      "O custo do fornecedor ou a taxa do marketplace subiu e o preço de um anúncio passou a dar prejuízo.",
    defaults: { in_app: true, email: true, push: true },
  },
  marketplace_fee_raised: {
    audience: "reseller",
    label: "Tarifa do marketplace subiu",
    description: "O marketplace passou a cobrar mais por venda e o seu lucro ficou menor.",
    defaults: { in_app: true, email: false },
  },
  supplier_payment_due: {
    audience: "reseller",
    label: "Falta pagar o fornecedor",
    description: "Um pacote saiu ou foi entregue e o fornecedor ainda não recebeu por ele.",
    defaults: { in_app: true, email: false, push: true },
  },
  // The team sees new tickets in the "Chamados" badge; nothing goes out.
  ticket_created: {
    audience: "staff",
    label: "Chamado novo",
    description: "Um lojista abriu um chamado.",
    defaults: {},
  },
};

/** Whether the event goes out on the channel, given the person's saved choice (if any). */
export function channelEnabled(
  event: NotificationEventName,
  channel: NotificationChannelName,
  saved: boolean | undefined,
): boolean {
  const fallback = NOTIFICATION_EVENT_DEFINITIONS[event].defaults[channel];
  if (fallback === undefined) {
    return false;
  }
  return saved ?? fallback;
}

/**
 * Whether a queued delivery of `event` may still go out by e-mail. A notice queued before its
 * e-mail was turned off stays in the bell only; names outside the catalog are left to the caller.
 */
export function eventMayEmail(event: string): boolean {
  if (!isNotificationEvent(event)) {
    return true;
  }
  return NOTIFICATION_EVENT_DEFINITIONS[event].defaults.email !== undefined;
}

const FOOTNOTE = "Você recebe este aviso pelas suas preferências de notificação no Perfil.";

export interface SalePaidNotice {
  orderId: string;
  externalOrderId: string;
  totalCents: number;
  firstItemTitle: string | null;
  itemCount: number;
}

function soldWhat(sale: SalePaidNotice): string {
  if (sale.firstItemTitle === null) {
    return `o pedido ${sale.externalOrderId}`;
  }
  if (sale.itemCount <= 1) {
    return sale.firstItemTitle;
  }
  return `${sale.firstItemTitle} e mais ${sale.itemCount - 1} ${sale.itemCount === 2 ? "item" : "itens"}`;
}

export function salePaidContent(sale: SalePaidNotice): NotificationContent {
  const total = formatCents(sale.totalCents);
  return {
    subject: `Venda paga de ${total}`,
    preview: `Pedido ${sale.externalOrderId}: organize o pagamento ao fornecedor.`,
    heading: `Você vendeu ${soldWhat(sale)}`,
    paragraphs: [
      `O pedido ${sale.externalOrderId} foi pago: ${total}.`,
      "Organize seu pagamento ao fornecedor e encaminhe o pedido para ele separar e enviar.",
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${sale.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface OrderDeliveredNotice {
  orderId: string;
  externalOrderId: string;
}

export function orderDeliveredContent(order: OrderDeliveredNotice): NotificationContent {
  return {
    subject: `Pedido ${order.externalOrderId} entregue`,
    preview: "Avalie o fornecedor enquanto a entrega está fresca.",
    heading: "Pedido entregue",
    paragraphs: [
      `O comprador recebeu o pedido ${order.externalOrderId}.`,
      "Avalie o fornecedor: a sua avaliação forma a nota dele.",
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${order.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface ShipmentLateNotice {
  orderId: string;
  externalOrderId: string;
  supplierName: string;
  delay: ShipmentDelay;
  /** The supplier hears its own missed time and is sent to its orders; the reseller, to the order. */
  recipient: "reseller" | "supplier";
}

function supplierLateContent(late: ShipmentLateNotice): NotificationContent {
  const label = SHIPMENT_DELAY_LABELS[late.delay];
  const step = late.delay === "accept_overdue" ? "aceitar" : "postar";
  return {
    subject: `${label}: pedido ${late.externalOrderId}`,
    preview: `Passou do prazo para ${step}.`,
    heading: label,
    paragraphs: [
      `O pedido ${late.externalOrderId} passou do prazo para ${step}.`,
      "Resolva hoje ou avise o revendedor pelo pedido, para a venda não perder a avaliação.",
    ],
    actionLabel: "Ver pedidos atrasados",
    actionPath: `/fornecedor/painel/pedidos?tab=problem&query=${encodeURIComponent(late.externalOrderId)}`,
    footnote: FOOTNOTE,
  };
}

export function shipmentLateContent(late: ShipmentLateNotice): NotificationContent {
  if (late.recipient === "supplier") {
    return supplierLateContent(late);
  }
  const label = SHIPMENT_DELAY_LABELS[late.delay];
  return {
    subject: `${label}: pedido ${late.externalOrderId}`,
    preview: `Envio de ${late.supplierName}.`,
    heading: label,
    paragraphs: [
      `O envio de ${late.supplierName} do pedido ${late.externalOrderId} passou do prazo.`,
      "Fale com o fornecedor e acompanhe o rastreio para não perder a avaliação da venda.",
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${late.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface SupplierPaymentsDueNotice {
  /** The oldest unpaid parcel: named when it is the only one. */
  first: { orderId: string; externalOrderId: string; supplierName: string; delivered: boolean };
  /** Unpaid parcels the notice is about, the first one included. */
  parcels: number;
}

/** Reminds the reseller of parcels already sent or delivered whose supplier was not paid. */
export function supplierPaymentsDueContent(notice: SupplierPaymentsDueNotice): NotificationContent {
  const { first, parcels } = notice;
  if (parcels === 1) {
    const step = first.delivered ? "já foi entregue" : "já saiu para entrega";
    return {
      subject: `Falta pagar o fornecedor: pedido ${first.externalOrderId}`,
      preview: `${first.supplierName} ainda não recebeu por este pacote.`,
      heading: "Falta pagar o fornecedor",
      paragraphs: [
        `O pacote do pedido ${first.externalOrderId} ${step}, e ${first.supplierName} ainda não recebeu por ele.`,
        "Abra o pedido para pagar com Pix ou cartão.",
      ],
      actionLabel: "Pagar o fornecedor",
      actionPath: `/pedidos/${first.orderId}`,
      footnote: FOOTNOTE,
    };
  }
  return {
    subject: `Falta pagar o fornecedor em ${parcels} pacotes`,
    preview: "Os pacotes já saíram, e os fornecedores ainda não receberam por eles.",
    heading: `Falta pagar o fornecedor em ${parcels} pacotes`,
    paragraphs: [
      `${parcels} pacotes já saíram ou foram entregues, e os fornecedores ainda não receberam por eles.`,
      "Abra a lista e pague cada um com Pix ou cartão.",
    ],
    actionLabel: "Ver os pedidos",
    actionPath: "/pedidos?view=operations&stage=payment_due",
    footnote: FOOTNOTE,
  };
}

export interface ShipmentProblemNotice {
  orderId: string;
  externalOrderId: string;
  problem: "not_delivered" | "returned";
  /** The supplier's notice leads to its panel; the reseller's to the order. */
  recipient: "reseller" | "supplier";
}

const SHIPMENT_PROBLEM_HEADINGS: Record<ShipmentProblemNotice["problem"], string> = {
  not_delivered: "Pacote não entregue",
  returned: "Pacote devolvido",
};

/** What each side does now. A return follows the return policy: reason first, then the check. */
function shipmentProblemNextStep(notice: ShipmentProblemNotice): string {
  const forSupplier = notice.recipient === "supplier";
  if (notice.problem === "returned") {
    return forSupplier
      ? "Confira o produto e responda a devolução no Suporte dentro do prazo. Sem resposta, vale o que o revendedor contar."
      : "Abra o pedido e conte ao fornecedor por que o comprador devolveu.";
  }
  return forSupplier
    ? "Confira o rastreio e combine com o revendedor o que fazer com o pacote."
    : "Fale com o comprador pelo chat da venda e acompanhe o rastreio.";
}

export function shipmentProblemContent(notice: ShipmentProblemNotice): NotificationContent {
  const heading = SHIPMENT_PROBLEM_HEADINGS[notice.problem];
  const forSupplier = notice.recipient === "supplier";
  return {
    subject: `${heading}: pedido ${notice.externalOrderId}`,
    preview: forSupplier
      ? "Veja o rastreio no seu painel."
      : "Avise o comprador e acompanhe o rastreio.",
    heading,
    paragraphs: [
      notice.problem === "not_delivered"
        ? `A transportadora não conseguiu entregar o pedido ${notice.externalOrderId}.`
        : `O pedido ${notice.externalOrderId} voltou para o remetente.`,
      shipmentProblemNextStep(notice),
    ],
    actionLabel: forSupplier ? "Ver no painel" : "Ver pedido",
    actionPath: forSupplier ? "/fornecedor/painel/pedidos" : `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface SaleUndoneNotice {
  orderId: string;
  externalOrderId: string;
  /** How the sale was undone after the parcel left the supplier. */
  undo: "returned" | "cancelled";
  recipient: "reseller" | "supplier";
  /** The supplier's orders tab that holds the parcel ("shipped", "closed"). */
  supplierTab?: string;
}

export const SALE_UNDONE_HEADINGS: Record<SaleUndoneNotice["undo"], string> = {
  returned: "Venda devolvida",
  cancelled: "Venda cancelada depois do envio",
};

/** What happened to the sale, in one sentence both sides read. */
export function saleUndoneFact(undo: SaleUndoneNotice["undo"], externalOrderId: string): string {
  return undo === "returned"
    ? `O comprador devolveu o pedido ${externalOrderId}.`
    : `O pedido ${externalOrderId} foi cancelado depois que o pacote saiu do fornecedor.`;
}

export const SALE_UNDONE_NEXT_STEPS: Record<SaleUndoneNotice["recipient"], string> = {
  reseller:
    "O comprador recebe o dinheiro de volta e a venda não conta mais. O produto volta para o fornecedor: você não precisa fazer nada.",
  supplier:
    "O produto volta para você pela transportadora. Quando chegar, confira se está tudo certo. Você não recebe por este pedido.",
};

function supplierOrderPath(notice: SaleUndoneNotice): string {
  const search = new URLSearchParams({
    tab: notice.supplierTab ?? "shipped",
    query: notice.externalOrderId,
  });
  return `/fornecedor/painel/pedidos?${search.toString()}`;
}

/** The sale was returned or cancelled after its parcel left: the reseller and the supplier hear it. */
export function saleUndoneContent(notice: SaleUndoneNotice): NotificationContent {
  const forSupplier = notice.recipient === "supplier";
  const heading = forSupplier ? "O produto volta para você" : SALE_UNDONE_HEADINGS[notice.undo];
  return {
    subject: `${heading}: pedido ${notice.externalOrderId}`,
    preview: forSupplier
      ? "Confira o produto quando ele chegar."
      : "O produto volta para o fornecedor.",
    heading,
    paragraphs: [
      saleUndoneFact(notice.undo, notice.externalOrderId),
      SALE_UNDONE_NEXT_STEPS[notice.recipient],
    ],
    actionLabel: forSupplier ? "Ver no painel" : "Ver pedido",
    actionPath: forSupplier ? supplierOrderPath(notice) : `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface SaleCancelledNotice {
  externalOrderId: string;
  /** Where the sale was cancelled ("no Mercado Livre", "na Shopee"), or null when unnamed. */
  channelPlace: string | null;
  /** The marketplace had already reported the order as sent: the supplier may have posted it. */
  maybePosted: boolean;
}

/** For the supplier: the sale of a parcel in its queue was cancelled, so it must not ship it. */
export function saleCancelledContent(notice: SaleCancelledNotice): NotificationContent {
  const where = notice.channelPlace === null ? "" : ` ${notice.channelPlace}`;
  return {
    subject: `Venda cancelada, não envie: pedido ${notice.externalOrderId}`,
    preview: "O pedido passou para Encerrados.",
    heading: "Venda cancelada: não envie",
    paragraphs: [
      `O pedido ${notice.externalOrderId} foi cancelado${where} e passou para Encerrados. O prazo dele não conta mais.`,
      notice.maybePosted
        ? "Se você ainda não postou, não envie o produto. Se já postou, a equipe do SellBridge confere com você antes de mexer no pagamento."
        : "Não envie o produto. Se você já separou, devolva ao estoque.",
    ],
    actionLabel: "Ver no painel",
    actionPath: "/fornecedor/painel/pedidos?tab=closed",
    footnote: FOOTNOTE,
  };
}

/** For the supplier: the buyer of a parcel in its queue asked to cancel, so it must not post it. */
export function supplierCancelRequestContent(externalOrderId: string): NotificationContent {
  const search = new URLSearchParams({ tab: "problem", query: externalOrderId });
  return {
    subject: `${SUPPLIER_CANCEL_REQUEST_HEADING}: pedido ${externalOrderId}`,
    preview: "Guarde o produto separado até a Shopee decidir.",
    heading: SUPPLIER_CANCEL_REQUEST_HEADING,
    paragraphs: [supplierCancelRequestMessage(externalOrderId)],
    actionLabel: "Ver o pedido",
    actionPath: `/fornecedor/painel/pedidos?${search.toString()}`,
    footnote: FOOTNOTE,
  };
}

/** For the supplier: the marketplace kept the sale, so the parcel it held back may be posted. */
export function supplierCancelRefusedContent(externalOrderId: string): NotificationContent {
  return {
    subject: `${SUPPLIER_CANCEL_REFUSED_HEADING}: pedido ${externalOrderId}`,
    preview: SUPPLIER_CANCEL_REFUSED_MESSAGE,
    heading: SUPPLIER_CANCEL_REFUSED_HEADING,
    paragraphs: [`Pedido ${externalOrderId}. ${SUPPLIER_CANCEL_REFUSED_MESSAGE}`],
    actionLabel: "Ver o pedido",
    actionPath: `/fornecedor/painel/pedidos?${new URLSearchParams({ query: externalOrderId }).toString()}`,
    footnote: FOOTNOTE,
  };
}

export interface TypedSaleDiffersNotice {
  orderId: string;
  externalOrderId: string;
  /** The channel as the subject of a sentence: "a Shopee". */
  channel: string;
  /** What the store sold and what the reseller typed: "2 × Tênis, 1 × Bolsa". */
  sold: string;
  typed: string;
}

/** For the reseller: the store brought a sale typed by hand before, with other products. */
export function typedSaleDiffersContent(notice: TypedSaleDiffersNotice): NotificationContent {
  return {
    subject: `Confira os produtos do pedido ${notice.externalOrderId}`,
    preview: "Os produtos da loja são diferentes dos que você digitou.",
    heading: "Os produtos não são os mesmos",
    paragraphs: [
      `Você registrou à mão o pedido ${notice.externalOrderId} com ${notice.typed}, mas ${notice.channel} informou ${notice.sold}.`,
      "O pedido continua com o que você digitou. Se estiver errado, fale com o fornecedor antes de ele enviar.",
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface OutOfStockCancelledNotice {
  orderId: string;
  externalOrderId: string;
  /** Where the sale is ("no Mercado Livre", "na Shopee"), or null when unnamed. */
  channelPlace: string | null;
  recipient: "reseller" | "supplier";
}

/**
 * The parcel stayed out of stock past its deadline, so SellBridge cancelled it: the reseller gets
 * a refund through the payment flow and still needs to cancel the marketplace sale. The supplier must not ship.
 */
export function outOfStockCancelledContent(notice: OutOfStockCancelledNotice): NotificationContent {
  const order = notice.externalOrderId;
  if (notice.recipient === "supplier") {
    return {
      subject: `Envio cancelado por falta de estoque: pedido ${order}`,
      preview: "Não envie o produto. O pedido passou para Encerrados.",
      heading: "Envio cancelado por falta de estoque",
      paragraphs: [
        `O pedido ${order} continuou sem estoque até o fim do prazo de envio, então cancelamos o envio.`,
        "Não envie o produto. Este cancelamento conta como seu no Desempenho.",
      ],
      actionLabel: "Ver no painel",
      actionPath: "/fornecedor/painel/pedidos?tab=closed",
      footnote: FOOTNOTE,
    };
  }
  const where = notice.channelPlace === null ? "" : ` ${notice.channelPlace}`;
  return {
    subject: `Envio cancelado por falta de estoque: pedido ${order}`,
    preview: `Falta só cancelar a venda${where}.`,
    heading: "Envio cancelado por falta de estoque",
    paragraphs: [
      `O fornecedor ficou sem o produto do pedido ${order} até o fim do prazo de envio. Cancelamos o envio. Você pode acompanhar pelo pedido a devolução do valor que pagou ao fornecedor.`,
      `Agora só falta cancelar a venda${where}: abra a venda lá e escolha cancelar. O comprador recebe o dinheiro de volta por lá.`,
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface RefundApprovalNotice {
  externalOrderId: string;
  amountCents: number;
}

/**
 * For a supplier paid straight into its own Asaas account, which asks it to approve every money
 * movement: until it approves the refund there, the reseller gets nothing back.
 */
export function refundApprovalContent(notice: RefundApprovalNotice): NotificationContent {
  return {
    subject: `Aprove a devolução do pedido ${notice.externalOrderId} no Asaas`,
    preview: `${formatCents(notice.amountCents)} esperam a sua aprovação.`,
    heading: "Aprove a devolução no Asaas",
    paragraphs: [
      `O pedido ${notice.externalOrderId} foi cancelado e ${formatCents(notice.amountCents)} precisam voltar para o revendedor.`,
      "O Asaas só devolve depois que você aprovar. Entre na sua conta do Asaas e aprove a devolução.",
    ],
    actionLabel: "Ver no painel",
    actionPath: "/fornecedor/painel/pedidos?tab=closed",
    footnote: FOOTNOTE,
  };
}

export type LateCancelledNotice = OutOfStockCancelledNotice;

/**
 * A paid parcel was not shipped 24 hours after its deadline, so SellBridge cancelled it: the
 * reseller's money goes back and the marketplace sale is still theirs to cancel.
 */
export function lateCancelledContent(notice: LateCancelledNotice): NotificationContent {
  const order = notice.externalOrderId;
  const title = "Envio cancelado: o prazo passou";
  if (notice.recipient === "supplier") {
    return {
      subject: `${title} (pedido ${order})`,
      preview: "Não envie o produto. O pedido passou para Encerrados.",
      heading: title,
      paragraphs: [
        `O pedido ${order} passou do prazo de envio sem ser enviado, então cancelamos o envio e o pagamento volta para o revendedor.`,
        "Não envie o produto. Se você já enviou, abra um chamado agora com o código de rastreio. Este cancelamento conta como seu no Desempenho.",
      ],
      actionLabel: "Ver no painel",
      actionPath: "/fornecedor/painel/pedidos?tab=closed",
      footnote: FOOTNOTE,
    };
  }
  const where = notice.channelPlace === null ? "" : ` ${notice.channelPlace}`;
  return {
    subject: `${title} (pedido ${order})`,
    preview: `Falta só cancelar a venda${where}.`,
    heading: title,
    paragraphs: [
      `O fornecedor não enviou o pedido ${order} no prazo. Cancelamos o envio e pedimos a devolução do valor que você pagou ao fornecedor. Acompanhe pelo pedido.`,
      `Agora só falta cancelar a venda${where}: abra a venda lá e escolha cancelar. O comprador recebe o dinheiro de volta por lá.`,
    ],
    actionLabel: "Ver pedido",
    actionPath: `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface StoreExpiredNotice {
  storeName: string;
}

export function storeExpiredContent(store: StoreExpiredNotice): NotificationContent {
  return {
    subject: `${store.storeName} precisa ser reconectada`,
    preview: "Pedidos e estoque estão parados nesta loja.",
    heading: "Reconecte a sua loja",
    paragraphs: [
      `O acesso à loja ${store.storeName} expirou.`,
      "Enquanto você não reconectar, pedidos novos não chegam e o estoque não atualiza.",
    ],
    actionLabel: "Reconectar loja",
    actionPath: "/lojas",
    footnote: FOOTNOTE,
  };
}

export interface StoreBuyerAddressNotice {
  storeName: string;
  supplierName: string;
}

export function storeBuyerAddressContent(notice: StoreBuyerAddressNotice): NotificationContent {
  return {
    subject: `${notice.storeName}: suas compras estão indo para o fornecedor`,
    preview: "Troque o endereço de compra no Mercado Livre para voltar a publicar.",
    heading: "Arrume o endereço de compra da loja",
    paragraphs: [
      `O endereço de compra da conta da loja ${notice.storeName} no Mercado Livre é o de ${notice.supplierName}. As suas compras pessoais vão chegar no fornecedor.`,
      "No Mercado Livre, deixe a sua casa como endereço de compra. O endereço do fornecedor fica só para envio e devolução.",
      "Até lá, a loja continua vendendo, mas não publica produtos novos.",
    ],
    actionLabel: "Ver como arrumar",
    actionPath: "/lojas",
    footnote: FOOTNOTE,
  };
}

export interface StorePickupAddressNotice {
  storeName: string;
  supplierName: string;
  marketplace: "shopee" | "mercado_livre";
}

/** No address in the notice: the stores page shows it to copy. */
export function storePickupAddressContent(notice: StorePickupAddressNotice): NotificationContent {
  if (notice.marketplace === "mercado_livre") {
    return {
      subject: `${notice.storeName}: ${notice.supplierName} mudou de endereço`,
      preview: "Confira o endereço de coleta da loja no Mercado Livre.",
      heading: "Confira o endereço de coleta da loja",
      paragraphs: [
        `${notice.supplierName} mudou de endereço. Confira se a loja ${notice.storeName} usa o endereço atual do fornecedor para coleta no Mercado Livre.`,
        "Em Lojas, confira o endereço do fornecedor. Atualize o endereço no Mercado Livre e toque em Já cadastrei.",
      ],
      actionLabel: "Ver o endereço novo",
      actionPath: "/lojas",
      footnote: FOOTNOTE,
    };
  }
  return {
    subject: `${notice.storeName}: ${notice.supplierName} mudou de endereço`,
    preview: "Cadastre o endereço novo na Shopee para as etiquetas voltarem a sair.",
    heading: "Cadastre o endereço novo do fornecedor",
    paragraphs: [
      `${notice.supplierName} mudou de endereço, e a loja ${notice.storeName} ainda não tem o endereço novo na Shopee.`,
      "Até lá, as etiquetas desta loja não saem, para nenhum pacote ir com o endereço antigo.",
      "Em Lojas, copie o endereço novo, cadastre na Central do Vendedor da Shopee e toque em Já cadastrei.",
    ],
    actionLabel: "Ver o endereço novo",
    actionPath: "/lojas",
    footnote: FOOTNOTE,
  };
}

export interface ListingFailedNotice {
  listingTitle: string;
  reason: string | null;
}

export function listingFailedContent(listing: ListingFailedNotice): NotificationContent {
  const reason = listing.reason?.trim();
  const fullPreview = reason || "O anúncio não foi publicado.";
  const preview =
    fullPreview.length <= NOTIFICATION_PREVIEW_MAX_LENGTH
      ? fullPreview
      : `${fullPreview.slice(0, NOTIFICATION_PREVIEW_MAX_LENGTH - 1).trimEnd()}…`;
  return {
    subject: `Falha na publicação: ${listing.listingTitle}`,
    preview,
    heading: "Um anúncio não foi publicado",
    paragraphs: [
      `O anúncio ${listing.listingTitle} não foi publicado.`,
      reason || "Abra o anúncio para ver o motivo e tentar de novo.",
    ],
    actionLabel: "Ver publicações com erro",
    actionPath: "/publicacoes?status=error",
    footnote: FOOTNOTE,
  };
}

/** What made the price stop paying: the supplier's new cost or what the marketplace charges. */
export type ListingLossCause = "supplier_cost" | "marketplace_fee";

const LISTING_LOSS_TEXTS: Readonly<
  Record<ListingLossCause, { preview: string; reason: (listingTitle: string) => string }>
> = {
  supplier_cost: {
    preview: "O custo subiu e o preço de hoje dá prejuízo. Ajuste o preço.",
    reason: (listingTitle) =>
      `O fornecedor subiu o custo de ${listingTitle}. Com o preço de hoje, cada venda daria prejuízo, então pausamos o anúncio.`,
  },
  marketplace_fee: {
    preview: "Com as taxas do marketplace, o preço de hoje dá prejuízo. Ajuste o preço.",
    reason: (listingTitle) =>
      `Com as taxas que o marketplace cobra hoje, cada venda de ${listingTitle} dá prejuízo, então pausamos o anúncio.`,
  },
};

export interface ListingLossPausedNotice {
  cause: ListingLossCause;
  listingTitle: string;
  /** What the floor check said, such as the lowest price that pays; null when it said nothing. */
  priceAdvice: string | null;
}

/** The listing would sell at a loss, so SellBridge paused it until the new price. */
export function listingLossPausedContent(notice: ListingLossPausedNotice): NotificationContent {
  const advice = notice.priceAdvice?.trim();
  const texts = LISTING_LOSS_TEXTS[notice.cause];
  return {
    subject: `Anúncio pausado: ${notice.listingTitle}`,
    preview: texts.preview,
    heading: "Um anúncio seu foi pausado para não dar prejuízo",
    paragraphs: [
      texts.reason(notice.listingTitle),
      advice ? `${advice.replace(/\.$/, "")}.` : "Aumente o preço para voltar a ter lucro.",
      "Ajuste o preço e o anúncio volta a vender sozinho.",
    ],
    actionLabel: "Ajustar preço",
    actionPath: `/publicacoes?query=${encodeURIComponent(notice.listingTitle)}`,
    footnote: FOOTNOTE,
  };
}

/** The marketplace charges more per sale; the listings that still pay stay on sale as they were. */
export function marketplaceFeeRaisedContent(channel: FeeChannel): NotificationContent {
  const title = `A tarifa ${FEE_CHANNEL_OWNERS[channel]} subiu`;
  return {
    subject: title,
    // The bell shows one line of it, about 36 characters on a phone.
    preview: "Anúncios no ar, mas com lucro menor.",
    heading: title,
    paragraphs: [
      "Os seus anúncios que ainda dão lucro continuam no ar, mas agora você ganha menos em cada venda.",
      "O preço não mudou. Se quiser ganhar o mesmo de antes, ajuste o preço dos seus anúncios.",
    ],
    actionLabel: "Ver publicações",
    actionPath: "/publicacoes",
    footnote: FOOTNOTE,
  };
}

export interface SupportReplyNotice {
  ticketId: string;
  subject: string;
}

/** The reply itself is not copied into the e-mail: it may carry account details. */
export function supportReplyContent(reply: SupportReplyNotice): NotificationContent {
  return {
    subject: `Nova resposta no seu chamado: ${reply.subject}`,
    preview: "A equipe de suporte do SellBridge respondeu.",
    heading: "O suporte respondeu",
    paragraphs: [
      `A equipe de suporte do SellBridge respondeu ao seu chamado "${reply.subject}".`,
      "Leia a resposta e continue a conversa pelo app.",
    ],
    actionLabel: "Ler a resposta",
    actionPath: `/suporte/${reply.ticketId}`,
    footnote: FOOTNOTE,
  };
}

export interface NewTicketNotice {
  ticketId: string;
  subject: string;
  storeName: string;
  categoryLabel: string;
}

/** For the support team; the message itself stays in the app (it may carry account details). */
export function newTicketContent(ticket: NewTicketNotice): NotificationContent {
  return {
    subject: `Chamado novo: ${ticket.subject}`,
    preview: `${ticket.storeName} · ${ticket.categoryLabel}`,
    heading: "Chegou um chamado novo",
    paragraphs: [
      `${ticket.storeName} abriu um chamado sobre ${ticket.categoryLabel.toLowerCase()}: "${ticket.subject}".`,
      "Assuma o chamado na fila para o lojista saber que alguém está cuidando.",
    ],
    actionLabel: "Abrir o chamado",
    actionPath: `/admin/chamados/${ticket.ticketId}`,
    footnote: "Você recebe este aviso por fazer parte da equipe de suporte do SellBridge.",
  };
}

export interface OrderMessageNotice {
  orderId: string;
  externalOrderId: string;
  /** The supplier's latest word is its "Sem estoque" mark: the notice names it. */
  outOfStock: boolean;
}

/**
 * The supplier wrote about an order. The text stays in the app, like support replies; only the
 * "Sem estoque" mark is named, so the reseller knows from the bell that the order is stuck.
 */
export function orderMessageContent(notice: OrderMessageNotice): NotificationContent {
  if (notice.outOfStock) {
    return {
      subject: `Sem estoque no pedido #${notice.externalOrderId}`,
      preview: "O fornecedor avisou que não tem o item agora.",
      heading: "O fornecedor está sem o item",
      paragraphs: [
        `O fornecedor avisou que não tem o item do pedido #${notice.externalOrderId} para enviar agora.`,
        "Abra o pedido para ver o que acontece e até quando o item pode chegar.",
      ],
      actionLabel: "Abrir o pedido",
      actionPath: `/pedidos/${notice.orderId}`,
      footnote: FOOTNOTE,
    };
  }
  return {
    subject: `Nova mensagem no pedido #${notice.externalOrderId}`,
    preview: "O fornecedor escreveu nas mensagens do pedido.",
    heading: "Você tem uma nova mensagem",
    paragraphs: [
      `O fornecedor escreveu nas mensagens do pedido #${notice.externalOrderId}.`,
      "Abra o pedido no SellBridge para ler e responder.",
    ],
    actionLabel: "Abrir o pedido",
    actionPath: `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface StoreOrderMessageNotice {
  externalOrderId: string;
  /** The Pedidos tab that lists the parcel, so the link opens where it is. */
  supplierTab: string;
}

/** For the supplier with a panel: a store wrote about an order. The text stays in the app. */
export function storeOrderMessageContent(notice: StoreOrderMessageNotice): NotificationContent {
  const search = new URLSearchParams({ tab: notice.supplierTab, query: notice.externalOrderId });
  return {
    subject: `Nova mensagem no pedido #${notice.externalOrderId}`,
    preview: "A loja escreveu nas mensagens do pedido.",
    heading: "Você tem uma nova mensagem",
    paragraphs: [
      `A loja que vendeu o pedido #${notice.externalOrderId} escreveu nas mensagens dele.`,
      "Abra o pedido no seu painel do SellBridge para ler e responder.",
    ],
    actionLabel: "Abrir o pedido",
    actionPath: `/fornecedor/painel/pedidos?${search.toString()}`,
    footnote: FOOTNOTE,
  };
}

export interface SupplierConversationNotice {
  ticketId: string;
  /** The conversation's heading ("O pedido está atrasado"): never what was written. */
  subject: string;
  /** Who is told: the supplier about a reseller's message, or the reseller about a reply. */
  recipient: "reseller" | "supplier";
  /** The store the conversation is about. */
  storeName: string;
}

/** A message between store and supplier. The text stays in the app: it may carry anything. */
export function supplierConversationContent(
  notice: SupplierConversationNotice,
): NotificationContent {
  const path = `/suporte/conversas/${notice.ticketId}`;
  if (notice.recipient === "supplier") {
    return {
      subject: `Mensagem de um revendedor: ${notice.subject}`,
      preview: `Loja ${notice.storeName}.`,
      heading: "Um revendedor escreveu para você",
      paragraphs: [
        `A loja ${notice.storeName} escreveu sobre "${notice.subject}".`,
        "Leia e responda pelo SellBridge, em Suporte, na aba Revendedores.",
      ],
      actionLabel: "Ler a mensagem",
      actionPath: path,
      footnote: FOOTNOTE,
    };
  }
  return {
    subject: `O fornecedor respondeu: ${notice.subject}`,
    preview: `Loja ${notice.storeName}.`,
    heading: "O fornecedor respondeu",
    paragraphs: [
      `O fornecedor da loja ${notice.storeName} respondeu sobre "${notice.subject}".`,
      "Leia a resposta e continue a conversa pelo SellBridge.",
    ],
    actionLabel: "Ler a resposta",
    actionPath: path,
    footnote: FOOTNOTE,
  };
}

export interface InvoiceAuthorizedNotice {
  orderId: string;
  shipmentId: string;
  externalOrderId: string;
  supplierName: string;
  invoiceNumber: string;
}

/** The note's files go attached; the order page keeps them for a later download. */
export function invoiceAuthorizedContent(notice: InvoiceAuthorizedNotice): NotificationContent {
  return {
    subject: `Nota fiscal do pedido #${notice.externalOrderId}`,
    preview: `Nota ${notice.invoiceNumber} emitida por ${notice.supplierName}.`,
    heading: "A nota fiscal foi emitida",
    paragraphs: [
      `${notice.supplierName} emitiu a nota fiscal ${notice.invoiceNumber} do pedido #${notice.externalOrderId}, direto para o comprador.`,
      "O XML e o DANFE (PDF) da nota também ficam no pedido, para baixar quando precisar.",
    ],
    actionLabel: "Abrir o pedido",
    actionPath: `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
    invoiceShipmentId: notice.shipmentId,
  };
}

export interface InvoiceAttentionNotice {
  externalOrderId: string;
}

/**
 * For the supplier: the note stopped and waits for them. The reason stays in the panel, since a
 * refusal from the ERP may quote the buyer's details.
 */
export function invoiceAttentionContent(notice: InvoiceAttentionNotice): NotificationContent {
  return {
    subject: `Nota fiscal com problema: pedido #${notice.externalOrderId}`,
    preview: "A nota não saiu. Veja no painel o que corrigir.",
    heading: "A nota fiscal não saiu",
    paragraphs: [
      `A nota fiscal do pedido #${notice.externalOrderId} parou e não vai sair sozinha.`,
      "Abra o pedido no seu painel, na aba Com problema: lá diz o que corrigir. Depois, toque em Tentar de novo.",
    ],
    actionLabel: "Ver no painel",
    actionPath: "/fornecedor/painel/pedidos?tab=problem",
    footnote: FOOTNOTE,
  };
}

/** When a buyer's claim is worth a notice: it opened, the marketplace took it over, or it ended. */
export type ClaimNoticeMoment = "opened" | "mediation" | "closed";

export interface ClaimNotice {
  orderId: string;
  externalOrderId: string;
  moment: ClaimNoticeMoment;
  /** The reseller answers the buyer; the supplier only follows (and may get the parcel back). */
  recipient: "reseller" | "supplier";
  /** The supplier's orders tab that holds the parcel, so the link lands on it. */
  supplierTab?: string;
}

const CLAIM_HEADINGS: Record<ClaimNoticeMoment, string> = {
  opened: "Reclamação aberta no Mercado Livre",
  mediation: "O Mercado Livre está mediando a reclamação",
  closed: "Reclamação encerrada",
};

function claimFacts(notice: ClaimNotice): string {
  const order = notice.externalOrderId;
  if (notice.moment === "opened") {
    return `O comprador do pedido ${order} abriu uma reclamação no Mercado Livre.`;
  }
  if (notice.moment === "mediation") {
    return `A reclamação do pedido ${order} passou para a mediação do Mercado Livre.`;
  }
  return `A reclamação do pedido ${order} foi encerrada no Mercado Livre.`;
}

function claimNextStep(notice: ClaimNotice): string {
  if (notice.recipient === "supplier") {
    return notice.moment === "closed"
      ? "Veja no pedido como ela terminou."
      : "O revendedor responde ao comprador. Veja no pedido o motivo e se há devolução.";
  }
  return notice.moment === "closed"
    ? "Veja no pedido como ela terminou e se houve devolução."
    : "Responda pelo Mercado Livre dentro do prazo para não perder a venda nem reputação.";
}

export function claimNoticeContent(notice: ClaimNotice): NotificationContent {
  const heading = CLAIM_HEADINGS[notice.moment];
  const forSupplier = notice.recipient === "supplier";
  return {
    subject: `${heading}: pedido ${notice.externalOrderId}`,
    preview: claimNextStep(notice),
    heading,
    paragraphs: [claimFacts(notice), claimNextStep(notice)],
    actionLabel: forSupplier ? "Ver no painel" : "Ver pedido",
    actionPath: forSupplier
      ? `/fornecedor/painel/pedidos?${new URLSearchParams({ tab: notice.supplierTab ?? "todo", query: notice.externalOrderId }).toString()}`
      : `/pedidos/${notice.orderId}`,
    footnote: FOOTNOTE,
  };
}

export interface ReceivingAccountWaitNotice {
  externalOrderId: string;
  supplierName: string;
}

/** For the supplier: a new parcel waits for its receiving account. */
export function receivingAccountNeededContent(
  notice: ReceivingAccountWaitNotice,
): NotificationContent {
  return {
    subject: `Pedido ${notice.externalOrderId} esperando sua conta de recebimento`,
    preview: "Ligue a conta no Asaas para aceitar o pedido.",
    heading: "Ligue sua conta de recebimento",
    paragraphs: [
      `O pedido ${notice.externalOrderId} chegou, mas só segue depois que sua conta de recebimento no Asaas for aprovada.`,
      "Abra Recebimentos no seu painel, abra a conta e envie os documentos. O revendedor paga você por ela.",
    ],
    actionLabel: "Ligar minha conta",
    actionPath: "/fornecedor/painel/recebimentos",
    footnote: FOOTNOTE,
  };
}

/** For the team: a parcel waits for its supplier's receiving account. */
export function receivingAccountWaitingContent(
  notice: ReceivingAccountWaitNotice,
): NotificationContent {
  return {
    subject: `Pedido ${notice.externalOrderId} parado: ${notice.supplierName} sem conta de recebimento`,
    preview: "O pedido só segue depois que o fornecedor ligar a conta.",
    heading: "Pedido parado sem conta de recebimento",
    paragraphs: [
      `O pedido ${notice.externalOrderId} espera ${notice.supplierName} ligar a conta de recebimento no Asaas. O fornecedor já foi avisado.`,
      "Se ele não ligar logo, fale com ele: o prazo de postagem do marketplace continua correndo.",
    ],
    actionLabel: "Ver em Problemas",
    actionPath: "/admin/problemas",
    footnote: FOOTNOTE,
  };
}
