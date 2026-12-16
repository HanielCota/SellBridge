import {
  type ConfirmedPickup,
  getMercadoLivreShipping,
  readShopeePickupOptions,
  sendMercadoLivreSaleInvoice,
  uploadShopeeSaleInvoice,
} from "@sellbridge/marketplaces";
import type { DatabaseExecutor, Transaction } from "@sellbridge/database";
import { withPickupAddressCheckTarget } from "@sellbridge/database/repositories";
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
import { isSupplierShopAddress } from "@/features/fulfillment/shop-sender-address";
import {
  prepareShopSender,
  type ShopAddressBook,
  shopAddressBook,
  type ShopSenderRefusal,
} from "@/features/fulfillment/shop-sender.server";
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
  if (access.marketplace === "shopee" && ask.allowGeneration && ask.format === "pdf") {
    await withShopeeSenderLock(tenantId, access, async (transaction) => {
      await requireShopSender(transaction, access, { tenantId, orderId }, ask.pickup);
      return true;
    });
  }
  // Made after the lock: Shopee may take long, and the lock holds a database connection.
  return labelProviders[access.marketplace](access, ask);
}

/**
 * The supplier's current address is the shop's sender, and a confirmed pickup still names it: a
 * supplier move rechecked between the pickup step and the label must not schedule the old address.
 */
async function requireShopSender(
  transaction: Transaction,
  access: LabelAccess,
  { tenantId, orderId }: { tenantId: string; orderId: string },
  pickup: ConfirmedPickup | undefined,
): Promise<void> {
  const book = shopAddressBook(access.store);
  const refusal = await shopSenderRefusal(tenantId, orderId, book, transaction);
  if (refusal !== null) throw shopSenderRefusalError(access.shopName, refusal);
  if (pickup === undefined) {
    return;
  }
  const supplier = await orderSupplierAddress(tenantId, orderId, transaction);
  if (supplier === null || isSupplierShopAddress(await book.read(), supplier, pickup.addressId)) {
    return;
  }
  throw conflictError(
    "O endereço de coleta do fornecedor mudou enquanto a etiqueta era pedida. Peça a etiqueta de novo para confirmar a coleta no endereço atual. Nenhuma etiqueta foi gerada.",
  );
}

/**
 * Address checks and rechecks share the shop's database lock. Only reading and flagging the shop's
 * addresses runs inside it, never the label itself.
 */
async function withShopeeSenderLock<Result>(
  tenantId: string,
  access: LabelAccess,
  run: (transaction: Transaction) => Promise<Result>,
): Promise<Result> {
  const result = await withPickupAddressCheckTarget(database, access.storeId, tenantId, run);
  if (result === null) throw conflictError("Reconecte a loja da Shopee para imprimir a etiqueta.");
  return result;
}
/** The addresses of the suppliers that ship the order; null for one with none on file. */
async function orderSupplierAddresses(
  tenantId: string,
  orderId: string,
  executor: DatabaseExecutor,
): Promise<(SupplierAddress | null)[]> {
  const rows = await orderSupplierProfiles(executor, tenantId, orderId);
  return rows.map((row) => readSupplierFiscalProfile(row.fiscalProfile)?.address ?? null);
}

/** The address of the one supplier that ships the order; null when it has none on file. */
async function orderSupplierAddress(
  tenantId: string,
  orderId: string,
  executor: DatabaseExecutor,
): Promise<SupplierAddress | null> {
  const addresses = await orderSupplierAddresses(tenantId, orderId, executor);
  if (addresses.length > 1) {
    throw conflictError(
      "Este pedido sai de mais de um fornecedor. Organize as coletas na Central do Vendedor da Shopee.",
    );
  }
  return addresses[0] ?? null;
}

/**
 * Why the order's Shopee label cannot be made yet, with the supplier's current address; null
 * when it may go on. Orders of several suppliers, or of a supplier with no address on file, keep
 * the checks they had.
 */
async function shopSenderRefusal(
  tenantId: string,
  orderId: string,
  book: ShopAddressBook,
  executor: DatabaseExecutor,
): Promise<{ reason: ShopSenderRefusal; address: SupplierAddress } | null> {
  const addresses = await orderSupplierAddresses(tenantId, orderId, executor);
  const [only] = addresses;
  if (addresses.length !== 1 || only === undefined || only === null) {
    return null;
  }
  const reason = await prepareShopSender(book, only);
  return reason === null ? null : { reason, address: only };
}

/** What the label request does about the carrier's pickup before asking Shopee for the label. */
export type ShopeePickupStep =
  | { kind: "proceed"; pickup: ConfirmedPickup | undefined }
  | { kind: "confirm"; confirmation: Omit<PickupConfirmation, "form" | "action"> }
  | { kind: "missing"; missing: PickupMissing };

/**
 * The pickup rule (decision of 2026-11-27): the carrier picks the parcel up at the supplier's
 * address, one of the reseller's Shopee pickup addresses, after the requester confirms it. A
 * confirmation is taken only while it still names the address and slot Shopee offers there. The
 * label route runs this before every Shopee label, pickup or drop-off: the supplier's current
 * address becomes the shop's pickup and return address, or the step stops with it to register.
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
  const { refusal } = await withShopeeSenderLock(tenantId, access, async (transaction) => ({
    refusal: await shopSenderRefusal(tenantId, orderId, shopAddressBook(access.store), transaction),
  }));
  const order = { externalOrderId: access.externalOrderId, shopName: access.shopName };
  if (refusal !== null) {
    const lines = supplierAddressLines(refusal.address);
    return {
      kind: "missing",
      missing: { ...order, supplierAddress: lines, ambiguous: refusal.reason === "ambiguous" },
    };
  }
  const options = await readShopeePickupOptions(
    shopeeApiConfig,
    access.store,
    access.externalOrderId,
  );
  if (options.kind === "not_needed") {
    return { kind: "proceed", pickup: undefined };
  }
  const supplierAddress = await orderSupplierAddress(tenantId, orderId, database);
  if (supplierAddress === null) {
    throw conflictError(
      "O endereço da empresa do fornecedor ainda não está no SellBridge, então não dá para agendar a coleta. O fornecedor cadastra em Marca, em Dados fiscais da empresa.",
    );
  }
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

interface RefusedLabel {
  readonly orderId: string;
  readonly error: unknown;
}

function shopSenderRefusalError(
  shopName: string,
  refusal: { reason: ShopSenderRefusal; address: SupplierAddress },
) {
  if (refusal.reason === "ambiguous") {
    return conflictError(
      `A loja ${shopName} tem mais de um endereço igual ao do fornecedor na Shopee. O revendedor precisa deixar só um, marcado como coleta e devolução. Nenhuma etiqueta foi gerada.`,
    );
  }
  return conflictError(
    `A loja ${shopName} ainda não tem o endereço atual do fornecedor cadastrado na Shopee. O revendedor precisa cadastrar e marcar como coleta e devolução: ${supplierAddressLines(refusal.address).join(" · ")}. Nenhuma etiqueta foi gerada.`,
  );
}

/** A database error is not caught here: inside the shop lock it ends the whole transaction. */
async function resolveBatchSender(
  executor: DatabaseExecutor,
  tenantId: string,
  check: AllowedCheck,
): Promise<{ check: AllowedCheck; address: SupplierAddress | null }> {
  const addresses = await orderSupplierAddresses(tenantId, check.orderId, executor);
  return { check, address: addresses.length === 1 ? (addresses[0] ?? null) : null };
}

/** Reads one shop address book and checks that the batch can share a single sender. */
async function withCurrentSender(
  executor: DatabaseExecutor,
  tenantId: string,
  allowed: readonly AllowedCheck[],
): Promise<{ allowed: AllowedCheck[]; refused: RefusedLabel[] }> {
  const [first] = allowed;
  if (first === undefined || first.access.marketplace !== "shopee") {
    return { allowed: [...allowed], refused: [] };
  }
  const resolved = await Promise.all(
    allowed.map((check) => resolveBatchSender(executor, tenantId, check)),
  );
  const senders = new Set(
    resolved.flatMap((entry) =>
      entry.address === null ? [] : [JSON.stringify(supplierAddressLines(entry.address))],
    ),
  );
  if (senders.size > 1) {
    const error = conflictError(
      "Imprima juntas só as etiquetas da Shopee com o mesmo endereço de remetente.",
    );
    return {
      allowed: [],
      refused: resolved.map((entry) => ({ orderId: entry.check.orderId, error })),
    };
  }

  const book = shopAddressBook(first.access.store);
  const checked = await Promise.all(
    resolved.map(async (entry) => {
      if (entry.address === null) return { check: entry.check, error: null };
      try {
        const reason = await prepareShopSender(book, entry.address);
        const error =
          reason === null
            ? null
            : shopSenderRefusalError(entry.check.access.shopName, {
                reason,
                address: entry.address,
              });
        return { check: entry.check, error };
      } catch (error) {
        return { check: entry.check, error };
      }
    }),
  );
  return {
    allowed: checked.flatMap((item) => (item.error === null ? [item.check] : [])),
    refused: checked.flatMap((item) =>
      item.error === null ? [] : [{ orderId: item.check.orderId, error: item.error }],
    ),
  };
}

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
  const passed = checks.flatMap((check) => (check.kind === "allowed" ? [check] : []));
  const [firstPassed] = passed;
  if (
    firstPassed !== undefined &&
    passed.some((check) => check.access.storeId !== firstPassed.access.storeId)
  )
    throw conflictError("Imprima juntas só as etiquetas de uma mesma loja");
  const labelChecksRefused = checks.flatMap((check) =>
    check.kind === "refused" ? [{ orderId: check.orderId, error: check.error }] : [],
  );
  const sender =
    firstPassed?.access.marketplace === "shopee"
      ? await withShopeeSenderLock(tenantId, firstPassed.access, async (transaction) =>
          withCurrentSender(transaction, tenantId, passed),
        )
      : await withCurrentSender(database, tenantId, passed);
  // Printed after the lock: Shopee may take long, and the lock holds a database connection.
  const batch = await printCheckedLabels(sender, ask);
  return { ...batch, refused: [...labelChecksRefused, ...batch.refused] };
}

async function printCheckedLabels(
  { allowed, refused }: { allowed: AllowedCheck[]; refused: RefusedLabel[] },
  ask: BatchLabelAsk,
): Promise<StoreLabelBatch> {
  const [first] = allowed;
  if (first === undefined) {
    return { files: [], printed: [], refused };
  }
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
