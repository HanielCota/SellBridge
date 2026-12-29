import type { AppNotification, NotificationKind } from "./notification-presenter";

export type NotificationTab = "all" | "sales" | "problems" | "messages";

/** Tabs of the bell panel, grouped by what the reseller has to do about each event. */
export const NOTIFICATION_TABS: readonly {
  value: NotificationTab;
  label: string;
  /** What the tab shows when it has nothing; null on "all", which keeps the panel's own copy. */
  empty: string | null;
}[] = [
  { value: "all", label: "Todas", empty: null },
  {
    value: "sales",
    label: "Vendas",
    empty: "Nenhuma venda nova. Quando alguém comprar, aparece aqui.",
  },
  {
    value: "problems",
    label: "Problemas",
    empty: "Nenhum problema por aqui. Tudo publicado e conectado.",
  },
  {
    value: "messages",
    label: "Mensagens",
    empty: "Nenhuma pergunta de comprador, resposta do suporte ou avaliação esperando por você.",
  },
];

const TAB_OF_KIND: Record<NotificationKind, Exclude<NotificationTab, "all">> = {
  sale: "sales",
  listing_error: "problems",
  store_problem: "problems",
  store_pickup_address: "problems",
  stock_shortage: "problems",
  shipment_cancelled: "problems",
  shipment_late: "problems",
  listing_unavailable: "problems",
  listing_loss: "problems",
  marketplace_fee_raised: "problems",
  invoice_stopped: "problems",
  marketplace_claim: "problems",
  support_reply: "messages",
  order_message: "messages",
  supplier_conversation: "messages",
  review_pending: "messages",
  buyer_question: "messages",
  invoice_issued: "sales",
  order_delivered: "sales",
  sale_undone: "problems",
  parcel_late_cancelled: "problems",
  cancel_requested: "problems",
  cancel_refused: "sales",
  supplier_payment_due: "problems",
  setup_reminder: "problems",
};

export function belongsToTab(notification: AppNotification, tab: NotificationTab): boolean {
  if (tab === "all") {
    return true;
  }
  return TAB_OF_KIND[notification.kind] === tab;
}
