/**
 * The buyer asked to cancel and the marketplace has not decided. Only Shopee reports the request
 * (`IN_CANCEL`), so the texts name it. The sale stays paid meanwhile (decision of 02/12/2026).
 */

export const BUYER_CANCEL_REQUEST_HEADING = "O comprador pediu para cancelar";
export const SUPPLIER_CANCEL_REQUEST_HEADING = "Não poste ainda: o comprador pediu para cancelar";

/** Once the marketplace keeps the sale: what the supplier reads in the notice and in the bell. */
export const SUPPLIER_CANCEL_REFUSED_HEADING = "Pode postar: o pedido continua valendo";
export const SUPPLIER_CANCEL_REFUSED_MESSAGE =
  "A Shopee não cancelou a venda. O seu prazo para postar ganhou o tempo em que o pacote ficou parado.";

/** What the supplier reads under the heading, naming the order when the place does not. */
export function supplierCancelRequestMessage(externalOrderId: string | null): string {
  const order = externalOrderId === null ? "este pedido" : `o pedido ${externalOrderId}`;
  return `A Shopee ainda não decidiu se cancela ${order}. Guarde o produto separado. Se o pedido continuar valendo, este aviso some e você pode postar. Se for cancelado, avisamos você.`;
}

/** Added for a parcel ready to leave: the supplier may have posted it before the request. */
export const SUPPLIER_ALREADY_POSTED_MESSAGE = "Já postou? Marque como enviado aqui embaixo.";

/** Where the order is when the buyer asks, which decides what the reseller should do. */
export type CancelRequestStage =
  "not_forwarded" | "unpaid" | "with_supplier" | "own_stock" | "shipped";

/** What the reseller reads: what happened, what is already done and what to do. */
export const RESELLER_CANCEL_REQUEST_MESSAGES: Record<CancelRequestStage, string> = {
  not_forwarded:
    "A Shopee ainda não decidiu. Espere a decisão antes de enviar ao fornecedor. Veja o pedido de cancelamento na Shopee.",
  unpaid:
    "A Shopee ainda não decidiu. Espere a decisão antes de pagar o fornecedor. Veja o pedido de cancelamento na Shopee.",
  with_supplier:
    "A Shopee ainda não decidiu. O fornecedor já vê o aviso para não postar. Veja o pedido de cancelamento na Shopee.",
  own_stock:
    "A Shopee ainda não decidiu. Não poste o produto até ela decidir. Veja o pedido de cancelamento na Shopee.",
  shipped:
    "A Shopee ainda não decidiu, e o pacote já saiu para o comprador. Veja o pedido de cancelamento na Shopee.",
};

export interface CancelRequestParcel {
  readonly catalogKind: "seller" | "supplier";
  /** Still to be posted, by the supplier or by the reseller. */
  readonly waitingToShip: boolean;
  /** The reseller can pay the supplier now and has not. */
  readonly paymentDue: boolean;
}

export interface CancelRequestOrder {
  readonly orderStatus: string;
  /** Every item is the reseller's own: there is no supplier to send it to. */
  readonly ownItemsOnly: boolean;
  /** The order's parcels, cancelled ones left out. */
  readonly parcels: readonly CancelRequestParcel[];
}

/** Where the order stands, from its status and its parcels. */
export function cancelRequestStage(order: CancelRequestOrder): CancelRequestStage {
  const { parcels } = order;
  if (
    parcels.length === 0 &&
    (order.orderStatus === "shipped" || order.orderStatus === "delivered")
  ) {
    return "shipped";
  }
  if (parcels.length === 0) {
    return order.ownItemsOnly ? "own_stock" : "not_forwarded";
  }
  const waiting = parcels.filter((parcel) => parcel.waitingToShip);
  if (waiting.length === 0) {
    return "shipped";
  }
  if (waiting.some((parcel) => parcel.catalogKind === "seller")) {
    return "own_stock";
  }
  return waiting.some((parcel) => parcel.paymentDue) ? "unpaid" : "with_supplier";
}
