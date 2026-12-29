import { readShopeeTrackingNumber } from "@sellbridge/marketplaces";
import { findSupplierDispatchParcel } from "@sellbridge/database/repositories";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { DISPATCHED_FULFILLMENT_STATUSES, shipmentUpdateSchema } from "@sellbridge/shared/schemas";
import { labelAccess } from "@/features/fulfillment/label-access.server";
import { loadMarketplaceShipping } from "@/features/fulfillment/marketplace.server";
import { shipParcelOnce } from "@/features/fulfillment/shipments.server";
import { database } from "@/lib/server/database";
import { shopeeApiConfig } from "@/lib/server/marketplaces";
import {
  dispatchesFromMarketplace,
  marketplaceDispatchFields,
  trackingNotReadyMessage,
} from "./marketplace-dispatch";

type DispatchParcel = NonNullable<Awaited<ReturnType<typeof findSupplierDispatchParcel>>>;

/** The code the marketplace gave the order now; on Shopee the label's own checks apply too. */
async function codeFromMarketplace(parcel: DispatchParcel): Promise<string | null> {
  if (parcel.marketplace === "mercado_livre") {
    const shipping = await loadMarketplaceShipping(parcel.tenantId, parcel.orderId);
    return shipping.trackingCode;
  }
  const access = await labelAccess(parcel.tenantId, parcel.orderId, { postedParcel: true });
  return await readShopeeTrackingNumber(shopeeApiConfig, access.store, access.externalOrderId);
}

/** The supplier's parcel, only when it ships on a marketplace label whose code we can read. */
async function labelParcel(input: { supplierId: string; shipmentId: string }) {
  const parcel = await findSupplierDispatchParcel(database, input);
  if (parcel === null) {
    throw notFoundError("Pacote não encontrado. Atualize a página e abra o pedido de novo.");
  }
  if (!dispatchesFromMarketplace(parcel)) {
    throw conflictError(
      "Este pacote não usa a etiqueta do marketplace. Escreva a transportadora e o código de rastreio.",
    );
  }
  return parcel;
}

/**
 * The tracking code to fill the dispatch form with: what the parcel holds, else what the
 * marketplace gives now. Null while there is none.
 *
 * @throws {AppError} NOT_FOUND when the supplier has no such parcel; CONFLICT when the parcel
 * does not ship on a marketplace label or the store cannot be read.
 */
export async function loadDispatchTrackingCode(input: {
  supplierId: string;
  shipmentId: string;
}): Promise<string | null> {
  const parcel = await labelParcel(input);
  const stored = marketplaceDispatchFields(parcel, null);
  if (stored !== null) {
    return stored.trackingCode;
  }
  // Only a parcel about to ship is worth a call to the marketplace.
  if (parcel.status !== "ready") {
    return null;
  }
  return marketplaceDispatchFields(parcel, await codeFromMarketplace(parcel))?.trackingCode ?? null;
}

/**
 * Marks a parcel that travels on the marketplace label as shipped when the form has no code: the
 * last try at reading it. A carrier the supplier typed is kept, and a parcel that already left
 * (a repeated request, a code typed meanwhile) stays as it is.
 *
 * @throws {AppError} NOT_FOUND when the supplier has no such parcel; CONFLICT when the parcel
 * does not ship on a marketplace label or is not ready, or the marketplace has no code for it yet.
 */
export async function dispatchFromMarketplace(input: {
  supplierId: string;
  shipmentId: string;
  carrier: string;
  note: string;
}) {
  const found = await labelParcel(input);
  if (DISPATCHED_FULFILLMENT_STATUSES.includes(found.status)) {
    return { statusChanged: false };
  }
  if (found.status !== "ready") {
    throw conflictError(
      "Este pacote não está pronto para envio. Atualize a página e confira a etapa do pedido.",
    );
  }
  const parcel = { ...found, carrier: input.carrier === "" ? found.carrier : input.carrier };
  const stored = marketplaceDispatchFields(parcel, null);
  const fields = stored ?? marketplaceDispatchFields(parcel, await codeFromMarketplace(parcel));
  if (fields === null) {
    throw conflictError(trackingNotReadyMessage(parcel.marketplace));
  }
  const update = shipmentUpdateSchema.parse({
    shipmentId: input.shipmentId,
    status: "shipped",
    ...fields,
    trackingUrl: "",
    note: input.note,
  });
  return await shipParcelOnce(update, { supplierId: input.supplierId });
}
