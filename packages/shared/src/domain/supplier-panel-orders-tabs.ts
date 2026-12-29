import type { FulfillmentStatus } from "../schemas/fulfillment.ts";
import type { PreparationHold } from "./receiving-rules.ts";
import {
  isOrderBlocked,
  isParcelComingBack,
  SUPPLIER_QUEUE_STATUSES,
} from "./supplier-panel-orders.ts";

export { BLOCKED_ORDER_STATUSES } from "./supplier-panel-orders.ts";

/**
 * The supplier's Pedidos tabs, in the order they show. "todo" is everything still in its hands;
 * the per-step tabs split it; "problem" gathers what needs a look before it costs a penalty.
 */
export const SUPPLIER_ORDER_TABS = [
  "todo",
  "forwarded",
  "accepted",
  "picking",
  "ready",
  "problem",
  "shipped",
  "closed",
] as const;
export type SupplierOrderTab = (typeof SUPPLIER_ORDER_TABS)[number];

export const SUPPLIER_ORDER_TAB_LABELS: Record<SupplierOrderTab, string> = {
  todo: "A fazer",
  forwarded: "Aceitar",
  accepted: "Imprimir etiqueta",
  picking: "Em separação",
  ready: "Pronto para envio",
  problem: "Com problema",
  shipped: "Enviados",
  closed: "Encerrados",
};

/**
 * The stages the supplier works through, shown as blocks: SellBridge accepts every paid order,
 * so the first one is printing the label. "todo", "forwarded" and "picking" stay valid for old
 * links but are not shown.
 */
export const SUPPLIER_ORDER_STAGES = [
  "accepted",
  "ready",
  "shipped",
] as const satisfies readonly SupplierOrderTab[];
export type SupplierOrderStage = (typeof SUPPLIER_ORDER_STAGES)[number];

/** Reachable from the stage row as smaller links: what needs a look, and the history. */
export const SUPPLIER_ORDER_SIDE_TABS = [
  "problem",
  "closed",
] as const satisfies readonly SupplierOrderTab[];

/** The first stage, where the list opens when no tab is asked for. */
export const DEFAULT_SUPPLIER_ORDER_TAB = "accepted" satisfies SupplierOrderTab;

/**
 * The tab a screen address opens: the old "Aceitar" and "Em separação" open the first stage,
 * where their parcels now wait for the label. "A fazer" (every queue parcel) stays, for the links
 * from the home and the reports.
 */
export function shownSupplierOrderTab(tab: SupplierOrderTab): SupplierOrderTab {
  return tab === "forwarded" || tab === "picking" ? DEFAULT_SUPPLIER_ORDER_TAB : tab;
}

const STAGES_SEARCHED_IN_FULL: readonly SupplierOrderTab[] = ["accepted", "ready"];

/**
 * The tab a search runs in: from "Imprimir etiqueta" or "Pronto para envio" it looks through
 * every order still in the supplier's hands ("A fazer"), so a buyer's order is found whichever of
 * the two stages it is in. Enviados, Com problema and Encerrados keep their own search.
 */
export function tabForSearch(tab: SupplierOrderTab, query: string | undefined): SupplierOrderTab {
  if (query === undefined || query.trim() === "") return tab;
  return STAGES_SEARCHED_IN_FULL.includes(tab) ? "todo" : tab;
}

/** Parcels settled for the supplier: nothing more to do, kept for the history. */
export const SUPPLIER_CLOSED_STATUSES = [
  "delivered",
  "cancelled",
  "returned",
  "not_delivered",
] as const satisfies readonly FulfillmentStatus[];

/** The statuses each tab lists; "problem" is a condition over the queue, not a status. */
export const SUPPLIER_TAB_STATUSES: Record<SupplierOrderTab, readonly FulfillmentStatus[]> = {
  todo: SUPPLIER_QUEUE_STATUSES,
  forwarded: ["forwarded"],
  // A parcel waiting for its payment, or one on the old separating step, still needs its label.
  accepted: ["forwarded", "accepted", "picking"],
  picking: ["picking"],
  ready: ["ready"],
  problem: SUPPLIER_QUEUE_STATUSES,
  shipped: ["shipped"],
  closed: SUPPLIER_CLOSED_STATUSES,
};

/** Queue tabs are sorted by deadline; history tabs by the latest change. */
export function isQueueTab(tab: SupplierOrderTab): boolean {
  return tab !== "shipped" && tab !== "closed";
}

/**
 * Why a parcel sits in "Com problema":
 * - `overdue`: past its accept or dispatch time (the marketplace may already penalize it);
 * - `email_failed`: the order e-mail never reached the supplier (`noteSupplierEmailFailed`);
 * - `order_blocked`: the sale is not released for shipping (pending, cancelled or returned);
 * - `receiving_account`: the supplier must connect its receiving account before accepting;
 * - `cancel_requested`: the buyer asked to cancel and the marketplace has not decided;
 * - `invoice_stopped`: the NF-e stopped in the ERP and waits for the supplier;
 * - `out_of_stock`: an item is short in stock, or the supplier marked the parcel "Sem estoque".
 */
export const SUPPLIER_ORDER_PROBLEMS = [
  "overdue",
  "email_failed",
  "order_blocked",
  "coming_back",
  "receiving_account",
  "cancel_requested",
  "invoice_stopped",
  "out_of_stock",
] as const;
export type SupplierOrderProblem = (typeof SUPPLIER_ORDER_PROBLEMS)[number];

export const SUPPLIER_ORDER_PROBLEM_LABELS: Record<SupplierOrderProblem, string> = {
  overdue: "Atrasado",
  email_failed: "E-mail do pedido não chegou",
  order_blocked: "Venda não liberada",
  coming_back: "Volta para você",
  receiving_account: "Conta de recebimento não ligada",
  cancel_requested: "O comprador pediu para cancelar",
  invoice_stopped: "Nota fiscal com problema",
  out_of_stock: "Sem estoque",
};

/** What to do about each problem, said next to it instead of a bare red badge. */
export const SUPPLIER_ORDER_PROBLEM_HINTS: Record<SupplierOrderProblem, string> = {
  overdue: "Poste hoje e marque como enviado. Se não der, avise o revendedor pelo pedido.",
  email_failed: "Siga as etapas pelo painel.",
  order_blocked: "Não separe nem despache. Fale com o revendedor.",
  coming_back: "A venda foi desfeita depois do envio. Confira o produto quando chegar.",
  receiving_account: "Ligue sua conta em Recebimentos para aceitar o pedido.",
  cancel_requested: "Guarde o produto separado até a Shopee decidir. O pedido se libera sozinho.",
  invoice_stopped: "Abra o pedido para ver o que corrigir na nota.",
  out_of_stock: "O revendedor vê o aviso no pedido. Quando o item chegar, avise pelo pedido.",
};

/**
 * The note of the supplier's "Sem estoque" mark. The mark holds while it is the parcel's latest
 * history entry: any later step or occurrence (the item arrived) clears it.
 */
export const SUPPLIER_OUT_OF_STOCK_NOTE =
  "Sem estoque: o fornecedor avisou que não tem o item para enviar agora.";

/** The occurrence that clears the mark: any later history entry does, this one says why. */
export const SUPPLIER_BACK_IN_STOCK_NOTE = "O item chegou: o fornecedor tem o item para enviar.";

/**
 * The note of the cancellation SellBridge makes when a parcel is still out of stock after its
 * deadline (Guilherme, 17/12/2026). It counts as the supplier's cancellation.
 */
export const OUT_OF_STOCK_CANCEL_NOTE =
  "Cancelado pelo SellBridge: o fornecedor ficou sem o produto até o fim do prazo de envio. Acompanhe pelo pedido a devolução do valor pago ao fornecedor.";

/**
 * The note of the cancellation SellBridge makes when a paid parcel was not shipped 24 hours after
 * its deadline (Guilherme, 27/12/2026). It counts as the supplier's cancellation.
 */
export const LATE_CANCEL_NOTE =
  "Cancelado pelo SellBridge: o prazo de envio passou e o fornecedor não enviou. Acompanhe pelo pedido a devolução do valor pago ao fornecedor.";

/** Notes of the cancellations SellBridge makes for something the supplier did not do. */
export const SUPPLIER_FAULT_CANCEL_NOTES = [OUT_OF_STOCK_CANCEL_NOTE, LATE_CANCEL_NOTE] as const;

export interface ProblemSignals {
  overdue: boolean;
  emailFailed: boolean;
  orderStatus: string;
  /** The parcel's own status: one that already left comes back instead of being held. */
  parcelStatus?: string;
  invoiceStopped: boolean;
  preparationHold?: PreparationHold | null;
  /** An item is short in stock, or the supplier marked the parcel "Sem estoque". */
  outOfStock?: boolean;
}

/** Every problem a queue parcel has, the most serious first. */
export function supplierOrderProblems(signals: ProblemSignals): SupplierOrderProblem[] {
  const comingBack = isParcelComingBack(signals.orderStatus, signals.parcelStatus ?? "");
  const blocked = isOrderBlocked(signals.orderStatus);
  const found: Record<SupplierOrderProblem, boolean> = {
    // A parcel coming back is not held: it already left.
    order_blocked: comingBack ? false : blocked,
    coming_back: comingBack,
    receiving_account: !blocked && signals.preparationHold === "receiving_account",
    cancel_requested: !blocked && signals.preparationHold === "buyer_cancel_request",
    overdue: signals.overdue,
    // A sale not released needs no note: "Venda não liberada" already says what to do.
    invoice_stopped: signals.invoiceStopped && !blocked,
    email_failed: signals.emailFailed,
    out_of_stock: signals.outOfStock === true && !blocked,
  };
  return (
    [
      "order_blocked",
      "coming_back",
      "cancel_requested",
      "out_of_stock",
      "receiving_account",
      "overdue",
      "invoice_stopped",
      "email_failed",
    ] as const
  ).filter((problem) => found[problem]);
}
