import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import {
  type FulfillmentStatus,
  type LabelFormat,
  SHIPMENT_ACTORS,
} from "@sellbridge/shared/schemas";
import { LABEL_STATUSES } from "@sellbridge/shared/supplier-order-labels";
import { BLOCKED_ORDER_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import {
  orders,
  orderShipments,
  shipmentEvents,
  shipmentLabelFiles,
  storeConnections,
  suppliers,
} from "../schema/index.ts";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
/** A cancelled parcel can go to the supplier again, with the same label. */
export const CANCELLED_LABEL_RETENTION_DAYS = 7;
/** For a parcel that left and whose delivery nobody confirms. */
export const SHIPPED_LABEL_RETENTION_DAYS = 30;
/** For a parcel that never leaves. */
export const UNUSED_LABEL_RETENTION_DAYS = 60;

/** A checked label file. `seal` encrypts it for the one parcel that will hold it. */
export interface ResellerLabelUpload {
  readonly format: LabelFormat;
  readonly sizeBytes: number;
  readonly seal: (shipmentId: string) => Buffer;
}

export interface StoredResellerLabel {
  readonly shipmentId: string;
  readonly orderId: string;
  readonly externalOrderId: string;
  readonly format: LabelFormat;
  readonly contentEnc: Buffer;
}

/**
 * The format of the reseller's file on a parcel, null without one. The file counts only while the
 * sale is one typed by hand: once its connected store takes the sale over, the store's label is it.
 */
export const resellerLabelFormatSql = sql<LabelFormat | null>`(
  select ${shipmentLabelFiles.format} from ${shipmentLabelFiles}
  where ${shipmentLabelFiles.shipmentId} = ${orderShipments.id} and ${storeConnections.manual}
)`;

/** When the reseller changed the file, so the supplier does not ship on the label already printed. */
export const resellerLabelReplacedAtSql = sql<Date | null>`(
  select ${shipmentLabelFiles.replacedAt} from ${shipmentLabelFiles}
  where ${shipmentLabelFiles.shipmentId} = ${orderShipments.id} and ${storeConnections.manual}
)`.mapWith((value: string | Date | null) => (value === null ? null : new Date(value)));

/** Keeps the label of a parcel created in this transaction. */
export async function saveNewParcelLabel(
  transaction: Transaction,
  shipmentId: string,
  upload: ResellerLabelUpload,
): Promise<void> {
  await transaction.insert(shipmentLabelFiles).values({
    shipmentId,
    format: upload.format,
    contentEnc: upload.seal(shipmentId),
    sizeBytes: upload.sizeBytes,
  });
}

/** The parcel, locked, when its label can still change; the order first, as every write here. */
async function lockParcelForLabel(
  transaction: Transaction,
  input: { tenantId: string; orderId: string; shipmentId: string },
): Promise<void> {
  const [order] = await transaction
    .select({ status: orders.status, storeId: orders.storeConnectionId })
    .from(orders)
    .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, input.tenantId)))
    .for("update");
  const [parcel] = await transaction
    .select({
      status: orderShipments.status,
      manualSale: storeConnections.manual,
      catalogKind: suppliers.catalogKind,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(orderShipments.id, input.shipmentId),
        eq(orderShipments.orderId, input.orderId),
        eq(orderShipments.tenantId, input.tenantId),
      ),
    );
  if (order === undefined || parcel === undefined || parcel.catalogKind !== "supplier") {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  if (!parcel.manualSale) {
    throw conflictError("Esta venda agora vem da sua loja: a etiqueta sai por lá, sozinha.");
  }
  const openStatuses: readonly string[] = LABEL_STATUSES;
  const blockedStatuses: readonly string[] = BLOCKED_ORDER_STATUSES;
  if (blockedStatuses.includes(order.status) || !openStatuses.includes(parcel.status)) {
    throw conflictError("O pacote já saiu ou foi cancelado: a etiqueta não muda mais.");
  }
}

const REPLACED_LABEL_NOTE = "Etiqueta trocada. Imprima a nova antes de enviar.";

/** A label that just arrived was never printed, whatever an earlier one on the parcel was. */
async function markLabelUnprinted(
  transaction: Transaction,
  shipmentId: string,
): Promise<FulfillmentStatus> {
  const [parcel] = await transaction
    .update(orderShipments)
    .set({ labelPrintedAt: null, labelPrintCount: 0, updatedAt: new Date() })
    .where(eq(orderShipments.id, shipmentId))
    .returning({ status: orderShipments.status });
  if (parcel === undefined) {
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
  }
  return parcel.status;
}

/** The new label starts unprinted, and the history tells the supplier to print it. */
async function announceReplacedLabel(transaction: Transaction, shipmentId: string): Promise<void> {
  const status = await markLabelUnprinted(transaction, shipmentId);
  await transaction.insert(shipmentEvents).values({
    shipmentId,
    status,
    actor: SHIPMENT_ACTORS.reseller,
    note: REPLACED_LABEL_NOTE,
  });
}

/** How many times one parcel's label can change: each one adds a row to its history. */
const MAX_LABEL_CHANGES = 20;

async function assertRoomForChange(transaction: Transaction, shipmentId: string): Promise<void> {
  const changes = await transaction
    .select({ id: shipmentEvents.id })
    .from(shipmentEvents)
    .where(
      and(eq(shipmentEvents.shipmentId, shipmentId), eq(shipmentEvents.note, REPLACED_LABEL_NOTE)),
    )
    .limit(MAX_LABEL_CHANGES);
  if (changes.length >= MAX_LABEL_CHANGES) {
    throw conflictError(
      "A etiqueta deste pacote já foi trocada muitas vezes. Abra um chamado para a equipe ajudar.",
    );
  }
}

/**
 * Adds or changes the label of a parcel that has not left.
 *
 * @throws {AppError} `NOT_FOUND` for another reseller's parcel or one she ships herself;
 * `CONFLICT` when the parcel already left or the sale now comes from a connected store.
 */
export async function putParcelLabel(
  database: Database,
  input: { tenantId: string; orderId: string; shipmentId: string; upload: ResellerLabelUpload },
): Promise<{ replaced: boolean }> {
  const { shipmentId, upload } = input;
  return database.transaction(async (transaction) => {
    await lockParcelForLabel(transaction, input);
    const [existing] = await transaction
      .select({ shipmentId: shipmentLabelFiles.shipmentId })
      .from(shipmentLabelFiles)
      .where(eq(shipmentLabelFiles.shipmentId, shipmentId));
    if (existing === undefined) {
      await saveNewParcelLabel(transaction, shipmentId, upload);
      await markLabelUnprinted(transaction, shipmentId);
      return { replaced: false };
    }
    await assertRoomForChange(transaction, shipmentId);
    await transaction
      .update(shipmentLabelFiles)
      .set({
        format: upload.format,
        contentEnc: upload.seal(shipmentId),
        sizeBytes: upload.sizeBytes,
        replacedAt: new Date(),
      })
      .where(eq(shipmentLabelFiles.shipmentId, shipmentId));
    await announceReplacedLabel(transaction, shipmentId);
    return { replaced: true };
  });
}

/** Whose parcels a label may be read from: a supplier's own, or those of one reseller's order. */
export type ParcelLabelOwner =
  { readonly supplierId: string } | { readonly tenantId: string; readonly orderId: string };

function ownedBy(owner: ParcelLabelOwner): SQL | undefined {
  if ("supplierId" in owner) {
    return eq(orderShipments.supplierId, owner.supplierId);
  }
  return and(
    eq(orderShipments.tenantId, owner.tenantId),
    eq(orderShipments.orderId, owner.orderId),
  );
}

/** The files of the owner's parcels; another owner's parcel is left out, as if it had no file. */
export async function readParcelLabels(
  database: DatabaseExecutor,
  owner: ParcelLabelOwner,
  shipmentIds: readonly string[],
): Promise<StoredResellerLabel[]> {
  if (shipmentIds.length === 0) {
    return [];
  }
  return database
    .select({
      shipmentId: shipmentLabelFiles.shipmentId,
      orderId: orders.id,
      externalOrderId: orders.externalOrderId,
      format: shipmentLabelFiles.format,
      contentEnc: shipmentLabelFiles.contentEnc,
    })
    .from(shipmentLabelFiles)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentLabelFiles.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        inArray(shipmentLabelFiles.shipmentId, [...shipmentIds]),
        eq(storeConnections.manual, true),
        ownedBy(owner),
      ),
    );
}

/**
 * Which event starts the clock. A later occurrence or tracking correction repeats "shipped", and
 * a parcel sent again can be cancelled again.
 */
const RETENTION_START = {
  cancelled: sql`max(${shipmentEvents.createdAt})`,
  shipped: sql`min(${shipmentEvents.createdAt})`,
} as const;

/** The parcel left, or was last cancelled, more than the days given ago. */
function inStatusSince(status: keyof typeof RETENTION_START, days: number, now: Date): SQL {
  const limit = new Date(now.getTime() - days * DAY_IN_MS).toISOString();
  return sql`coalesce((
    select ${RETENTION_START[status]} from ${shipmentEvents}
    where ${shipmentEvents.shipmentId} = ${orderShipments.id} and ${shipmentEvents.status} = ${status}
  ), ${orderShipments.updatedAt}) < ${limit}::timestamptz`;
}

/**
 * Deletes the label files nobody needs: the parcel was delivered or came back, the connected store
 * took the sale over, or the time of a cancelled, a shipped or a forgotten parcel is over.
 * Returns how many were deleted.
 */
export async function deleteFinishedLabelFiles(
  database: Database,
  now: Date = new Date(),
): Promise<number> {
  const forgotten = new Date(now.getTime() - UNUSED_LABEL_RETENTION_DAYS * DAY_IN_MS).toISOString();
  const finished = database
    .select({ id: orderShipments.id })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(shipmentLabelFiles, eq(shipmentLabelFiles.shipmentId, orderShipments.id))
    .where(
      or(
        inArray(orderShipments.status, ["delivered", "returned"]),
        eq(orders.status, "returned"),
        eq(storeConnections.manual, false),
        and(
          eq(orderShipments.status, "cancelled"),
          inStatusSince("cancelled", CANCELLED_LABEL_RETENTION_DAYS, now),
        ),
        and(
          inArray(orderShipments.status, ["shipped", "not_delivered"]),
          inStatusSince("shipped", SHIPPED_LABEL_RETENTION_DAYS, now),
        ),
        sql`coalesce(${shipmentLabelFiles.replacedAt}, ${shipmentLabelFiles.createdAt}) < ${forgotten}::timestamptz`,
      ),
    );
  const deleted = await database
    .delete(shipmentLabelFiles)
    .where(inArray(shipmentLabelFiles.shipmentId, finished))
    .returning({ shipmentId: shipmentLabelFiles.shipmentId });
  return deleted.length;
}
