import { type StoreCredentials } from "@sellbridge/marketplaces";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { isLabelMarketplace, MANUAL_SALE_LABEL } from "@sellbridge/shared/supplier-order-labels";
import { findOnBehalfLabelParcels, findOrderLabelParcels } from "@sellbridge/database/repositories";
import { HOLD_REFUSALS } from "@sellbridge/shared/receiving-rules";
import { onBehalfLabelRefusal } from "@sellbridge/shared/reseller-invoice";
import { labelSharingRefusal } from "@/features/fulfillment/label-sharing";
import { isShippingBlocked } from "@/features/fulfillment/shipping-block";
import { database } from "@/lib/server/database";
import { tokenCipher } from "@/lib/server/marketplaces";
import { findOrderStore } from "@sellbridge/database/repositories/marketplace-access";

export async function orderStore(tenantId: string, orderId: string) {
  const row = await findOrderStore(database, tenantId, orderId);
  if (!row)
    throw notFoundError(
      "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
    );
  return row;
}

export function storeCredentials(
  store: Awaited<ReturnType<typeof orderStore>>["store"],
): StoreCredentials {
  if (store.status !== "connected" || !store.accessTokenEnc)
    throw conflictError("Reconecte a loja para consultar o envio");
  if (store.expiresAt && store.expiresAt.getTime() <= Date.now())
    throw conflictError("Token da loja expirado. Aguarde a renovação ou reconecte a loja.");
  return {
    externalShopId: store.externalShopId,
    accessToken: tokenCipher.decrypt(store.accessTokenEnc),
  };
}

/**
 * The store access for one order's label, after the checks every label passes. Reading the code of
 * a parcel already posted (`postedParcel`) still works while the buyer's request to cancel is open.
 */
export async function labelAccess(
  tenantId: string,
  orderId: string,
  { postedParcel = false }: { postedParcel?: boolean } = {},
) {
  const refusal = labelSharingRefusal(await findOrderLabelParcels(database, tenantId, orderId));
  if (refusal !== null) throw conflictError(refusal);
  const row = await orderStore(tenantId, orderId);
  if (!isLabelMarketplace(row.store.marketplace))
    throw conflictError(
      "Etiqueta de postagem disponível para Mercado Livre, Shopee e TikTok Shop. Nos demais envios, registre a transportadora e o rastreio manualmente.",
    );
  if (row.store.manual) throw conflictError(MANUAL_SALE_LABEL.description);
  if (isShippingBlocked(row.orderStatus)) throw conflictError("Pedido sem liberação para envio");
  if (row.cancelRequestedAt !== null && !postedParcel)
    throw conflictError(HOLD_REFUSALS.buyer_cancel_request);
  const notesRefusal = onBehalfLabelRefusal(
    await findOnBehalfLabelParcels(database, { tenantId, orderId }),
    row.store.marketplace,
    orderId,
  );
  if (notesRefusal !== null) throw conflictError(notesRefusal);
  return {
    storeId: row.store.id,
    marketplace: row.store.marketplace,
    store: storeCredentials(row.store),
    shopName: row.store.shopName,
    externalOrderId: row.externalOrderId,
  };
}

export type LabelAccess = Awaited<ReturnType<typeof labelAccess>>;
