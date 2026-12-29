/**
 * Where the marketplace says a sale's parcel is, before SellBridge sends the sale to a supplier.
 * "waiting" is the only stage nobody has touched; "handled" means the label was already issued or
 * may have been, or the parcel failed, came back or was cancelled.
 */
export type SaleParcelStage = "waiting" | "handled" | "shipped" | "delivered";
