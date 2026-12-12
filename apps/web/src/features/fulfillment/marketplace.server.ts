import {
  type ConfirmedPickup,
  getMercadoLivreShipping,
  readShopeePickupOptions,
  sendMercadoLivreSaleInvoice,
  uploadShopeeSaleInvoice,
} from "@sellbridge/marketplaces";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import {
  individualLabelMessage,
  isBatchLabelMarketplace,
} from "@sellbridge/shared/supplier-order-labels";
import { readSupplierFiscalProfile } from "@sellbridge/shared/supplier-fiscal";
import type { PickupConfirmation, PickupMissing } from "@/features/fulfillment/pickup-page";
import {
  type SupplierAddress,
  supplierAddressLines,
  supplierPickup,
} from "@/features/fulfillment/shopee-pickup";
import { saleNoteXmlRefusal } from "@/features/fulfillment/sale-note-xml";
import { database } from "@/lib/server/database";
import { mercadoLivreApiConfig, shopeeApiConfig } from "@/lib/server/marketplaces";
import {
  orderSupplierProfiles,
  findParcelOrder,
} from "@sellbridge/database/repositories/marketplace-access";
import { labelAccess, orderStore, storeCredentials, type LabelAccess } from "./label-access.server";
import {
  labelProviders,
  batchProviders,
  type LabelAsk,
  type OrderLabel,
  type StoreLabelBatch,
  type BatchLabelAsk,
} from "./label-providers.server";

async function shippingAccess(tenantId: string, orderId: string) {
  const row = await orderStore(tenantId, orderId);
  if (row.store.marketplace !== "mercado_livre")
    throw conflictError(
      "Consulta automática do envio disponível para Mercado Livre. Nos demais envios, registre a transportadora e o rastreio manualmente.",
    );
  return { store: storeCredentials(row.store), externalOrderId: row.externalOrderId };
}
export async function loadMarketplaceShipping(tenantId: string, orderId: string) {
  const access = await shippingAccess(tenantId, orderId);
  return getMercadoLivreShipping(mercadoLivreApiConfig, access.store, access.externalOrderId);
}

/** One order's label in the format asked for, with the marketplace's order number. */
export async function loadMarketplaceLabel(
  tenantId: string,
  orderId: string,
  ask: LabelAsk,
): Promise<OrderLabel> {
  const access = await labelAccess(tenantId, orderId);
  return labelProviders[access.marketplace](access, ask);
}
/** The address of the one supplier that ships the order; null when it has none on file. */
async function orderSupplierAddress(
  tenantId: string,
  orderId: string,
): Promise<SupplierAddress | null> {
  const rows = await orderSupplierProfiles(database, tenantId, orderId);
  const [row] = rows;
  if (rows.length > 1) {
    throw conflictError(
      "Este pedido sai de mais de um fornecedor. Organize as coletas na Central do Vendedor da Shopee.",
    );
  }
  return row === undefined ? null : (readSupplierFiscalProfile(row.fiscalProfile)?.address ?? null);
}

/** What the label request does about the carrier's pickup before asking Shopee for the label. */
export type ShopeePickupStep =
  | { kind: "proceed"; pickup: ConfirmedPickup | undefined }
  | { kind: "confirm"; confirmation: Omit<PickupConfirmation, "form" | "action"> }
  | { kind: "missing"; missing: PickupMissing };

/**
 * The pickup rule (decision of 2026-11-27): the carrier picks the parcel up at the supplier's
 * address, one of the reseller's Shopee pickup addresses, after the requester confirms it. A
 * confirmation is taken only while it still names the address and slot Shopee offers there.
 *
 * @throws {AppError} CONFLICT when the supplier's address is not on file, or several suppliers
 * ship the order.
 */
export async function shopeePickupStep(
  tenantId: string,
  orderId: string,
  confirmed: ConfirmedPickup | null,
): Promise<ShopeePickupStep> {
  const access = await labelAccess(tenantId, orderId);
  if (access.marketplace !== "shopee") {
    return { kind: "proceed", pickup: undefined };
  }
  const options = await readShopeePickupOptions(
    shopeeApiConfig,
    access.store,
    access.externalOrderId,
  );
  if (options.kind === "not_needed") {
    return { kind: "proceed", pickup: undefined };
  }
  const supplierAddress = await orderSupplierAddress(tenantId, orderId);
  if (supplierAddress === null) {
    throw conflictError(
      "O endereço da empresa do fornecedor ainda não está no SellBridge, então não dá para agendar a coleta. O fornecedor cadastra em Marca, em Dados fiscais da empresa.",
    );
  }
  const order = { externalOrderId: access.externalOrderId, shopName: access.shopName };
  const match = supplierPickup(options.addresses, supplierAddress);
  if (match.kind !== "match") {
    const lines = supplierAddressLines(supplierAddress);
    return {
      kind: "missing",
      missing: { ...order, supplierAddress: lines, ambiguous: match.kind === "ambiguous" },
    };
  }
  const { choice } = match;
  if (confirmed?.addressId === choice.addressId && confirmed.pickupTimeId === choice.pickupTimeId) {
    return { kind: "proceed", pickup: confirmed };
  }
  return { kind: "confirm", confirmation: { ...order, choice } };
}

type LabelCheck =
  | { kind: "allowed"; orderId: string; access: LabelAccess }
  | { kind: "refused"; orderId: string; error: unknown };

async function labelCheck(tenantId: string, orderId: string): Promise<LabelCheck> {
  try {
    const access = await labelAccess(tenantId, orderId);
    if (!isBatchLabelMarketplace(access.marketplace)) {
      return {
        kind: "refused",
        orderId,
        error: conflictError(
          individualLabelMessage(access.marketplace) ?? "Abra o pedido para imprimir a etiqueta.",
        ),
      };
    }
    return { kind: "allowed", orderId, access };
  } catch (error) {
    return { kind: "refused", orderId, error };
  }
}

type AllowedCheck = Extract<LabelCheck, { kind: "allowed" }>;

/**
 * The labels of several orders of one reseller store: one file for Mercado Livre, one per carrier
 * for Shopee. An order that fails a check, or whose label the marketplace refuses, is reported
 * and never fails the others.
 *
 * @throws {AppError} CONFLICT when the orders are not all of one store.
 */
export async function loadMarketplaceLabels(
  tenantId: string,
  orderIds: readonly string[],
  ask: BatchLabelAsk,
): Promise<StoreLabelBatch> {
  const checks = await Promise.all(
    orderIds.map(async (orderId) => await labelCheck(tenantId, orderId)),
  );
  const allowed = checks.flatMap((check) => (check.kind === "allowed" ? [check] : []));
  const refused = checks.flatMap((check) =>
    check.kind === "refused" ? [{ orderId: check.orderId, error: check.error }] : [],
  );
  const [first] = allowed;
  if (first === undefined) {
    return { files: [], printed: [], refused };
  }
  if (allowed.some((check) => check.access.storeId !== first.access.storeId))
    throw conflictError("Imprima juntas só as etiquetas de uma mesma loja");
  const batch = await storeBatch(first, allowed, ask);
  const orderIdByExternal = new Map(
    allowed.map((check) => [check.access.externalOrderId, check.orderId]),
  );
  // The marketplace answers with the ids it was asked for: any other id is a bug, never skipped.
  const internal = (externalOrderId: string) => {
    const orderId = orderIdByExternal.get(externalOrderId);
    if (orderId === undefined) {
      throw new Error(`Label batch answered for an order it was not asked for: ${externalOrderId}`);
    }
    return orderId;
  };
  return {
    files: batch.files,
    printed: batch.printed.map((label) => ({ ...label, orderId: internal(label.orderId) })),
    refused: [
      ...refused,
      ...batch.refused.map((item) => ({ orderId: internal(item.orderId), error: item.error })),
    ],
  };
}

async function storeBatch(
  first: AllowedCheck,
  allowed: readonly AllowedCheck[],
  ask: BatchLabelAsk,
): Promise<StoreLabelBatch> {
  const externalOrderIds = allowed.map((check) => check.access.externalOrderId);
  const { marketplace, store } = first.access;
  if (!isBatchLabelMarketplace(marketplace))
    throw conflictError("Abra o pedido para imprimir a etiqueta.");
  return batchProviders[marketplace](store, externalOrderIds, ask);
}
/**
 * Sends the reseller's own sale note (its XML) to the parcel's order on Mercado Livre or Shopee,
 * where the label needs it. Other marketplaces take the typed key instead. A Shopee order that
 * takes no note (Correios) keeps the note here all the same.
 *
 * @throws {AppError} NOT_FOUND when the parcel is not the reseller's; CONFLICT when the order is on
 * another marketplace or the store must be reconnected; EXTERNAL_PROVIDER when the marketplace
 * refuses the note, with the reason.
 */
export async function sendResellerSaleNoteToMarketplace(
  tenantId: string,
  input: { shipmentId: string; accessKey: string; xml: string },
): Promise<void> {
  const parcel = await findParcelOrder(database, tenantId, input.shipmentId);
  if (parcel === undefined)
    throw notFoundError(
      "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
    );
  const row = await orderStore(tenantId, parcel.orderId);
  const refusal = saleNoteXmlRefusal(row.store.marketplace);
  if (refusal !== null) {
    throw conflictError(refusal);
  }
  const send = { orderId: row.externalOrderId, accessKey: input.accessKey, xml: input.xml };
  if (row.store.marketplace === "shopee") {
    await uploadShopeeSaleInvoice(shopeeApiConfig, storeCredentials(row.store), send);
    return;
  }
  await sendMercadoLivreSaleInvoice(mercadoLivreApiConfig, storeCredentials(row.store), send);
}
export type {
  OrderLabel,
  LabelAsk,
  BatchPrintedLabel,
  StoreLabelFile,
  BatchLabelAsk,
  StoreLabelBatch,
} from "./label-providers.server";
