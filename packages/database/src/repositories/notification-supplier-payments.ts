import { supplierPaymentsDueContent } from "@sellbridge/shared/notification-events";
import { SUPPLIER_QUEUE_STATUSES } from "@sellbridge/shared/supplier-panel-orders";
import { and, asc, eq, inArray, isNotNull, max, not, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  notificationDeliveries,
  orders,
  orderShipments,
  supplierPaymentAccounts,
  suppliers,
} from "../schema/index.ts";
import { clipText, notifyWorkspace } from "./notification-producers.ts";
import { orderCancelRequested } from "./shipment-timing.ts";
import { supplierPaymentDue } from "./supplier-payments-due.ts";

const HOUR_IN_MS = 60 * 60 * 1000;
/** A reseller hears about unpaid parcels at most once in this time, however many there are. */
export const PAYMENT_REMINDER_INTERVAL_IN_MS = 24 * HOUR_IN_MS;
/**
 * How far back the first reminder of a reseller looks: a parcel that moved before this was
 * already old news when the reminders began.
 */
const FIRST_REMINDER_LOOKBACK_IN_MS = 3 * 24 * HOUR_IN_MS;
const DAYS_FROM_DELIVERY_TO_LAST_REMINDER = 7;

const EVENT = "supplier_payment_due";
/** Names the reseller too: a person in two organizations hears about each one. */
function reminderKey(tenantId: string, at: string): string {
  return `supplier-payments-due:${tenantId}:${at}`;
}

function firstEventAt(status: "shipped" | "delivered") {
  return sql`(
    select min(step.created_at) from shipment_events step
    where step.shipment_id = ${orderShipments.id} and step.status = ${status}
  )`;
}

/** Since when the supplier can receive: no one could pay it before. */
const receivingSince = sql`(
  select ${supplierPaymentAccounts.connectedAt} from ${supplierPaymentAccounts}
  where ${supplierPaymentAccounts.supplierId} = ${orderShipments.supplierId}
    and ${supplierPaymentAccounts.provider} = 'asaas'
)`;

/**
 * The parcel's latest moment worth a reminder: it left, it arrived, or a week passed since it
 * arrived. Only the latest counts, so a parcel whose steps came together is remembered once.
 */
function reminderMoment(now: Date) {
  const deliveredAt = firstEventAt("delivered");
  const weekLater = sql`${deliveredAt} + make_interval(days => ${DAYS_FROM_DELIVERY_TO_LAST_REMINDER})`;
  const latestStep = sql`(case
    when ${weekLater} <= ${now.toISOString()}::timestamptz then ${weekLater}
    else coalesce(${deliveredAt}, ${firstEventAt("shipped")})
  end)`;
  return sql<Date | null>`(case
    when ${latestStep} is null then null
    else greatest(${latestStep}, ${receivingSince})
  end)`.mapWith((value: string | null) => (value === null ? null : new Date(value)));
}

/**
 * Parcels sent or delivered whose supplier was not paid, as a single bell entry: it moves back to
 * the top when one of them leaves, arrives or completes a week since it arrived.
 */
export interface SupplierPaymentDueEvent {
  kind: "supplier_payment_due";
  /** The order of the parcel that moved last. */
  entityId: string;
  at: Date;
  externalOrderId: string;
  supplierName: string;
  parcels: number;
}

interface UnpaidParcel {
  tenantId: string;
  orderId: string;
  externalOrderId: string;
  supplierName: string;
  delivered: boolean;
  remindAt: Date;
}

async function listUnpaidParcels(
  database: Database,
  input: { now: Date; tenantId?: string | undefined },
): Promise<UnpaidParcel[]> {
  const remindAt = reminderMoment(input.now);
  const rows = await database
    .select({
      tenantId: orderShipments.tenantId,
      orderId: orders.id,
      externalOrderId: orders.externalOrderId,
      supplierName: suppliers.name,
      delivered: sql<boolean>`${orderShipments.status} = 'delivered'`,
      remindAt,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        input.tenantId === undefined ? undefined : eq(orderShipments.tenantId, input.tenantId),
        supplierPaymentDue(),
        // While the marketplace decides on a cancellation, the reseller is told to wait to pay.
        or(
          notInArray(orderShipments.status, [...SUPPLIER_QUEUE_STATUSES]),
          not(orderCancelRequested),
        ),
        isNotNull(remindAt),
      ),
    )
    .orderBy(asc(orderShipments.createdAt));
  return rows.flatMap((row) => (row.remindAt === null ? [] : [{ ...row, remindAt: row.remindAt }]));
}

export async function supplierPaymentDueEvents(
  database: Database,
  tenantId: string,
): Promise<SupplierPaymentDueEvent[]> {
  const parcels = await listUnpaidParcels(database, { now: new Date(), tenantId });
  const latest = parcels
    .toSorted((first, second) => second.remindAt.getTime() - first.remindAt.getTime())
    .at(0);
  if (latest === undefined) {
    return [];
  }
  return [
    {
      kind: "supplier_payment_due",
      entityId: latest.orderId,
      at: latest.remindAt,
      externalOrderId: latest.externalOrderId,
      supplierName: latest.supplierName,
      parcels: parcels.length,
    },
  ];
}

/** When each of these resellers was last reminded, read from the notices' own keys. */
async function lastReminders(
  database: Database,
  tenantIds: readonly string[],
): Promise<Map<string, Date>> {
  if (tenantIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .select({
      tenantId: notificationDeliveries.tenantId,
      key: max(notificationDeliveries.dedupeKey),
    })
    .from(notificationDeliveries)
    .where(
      and(
        inArray(notificationDeliveries.tenantId, [...tenantIds]),
        eq(notificationDeliveries.event, EVENT),
      ),
    )
    .groupBy(notificationDeliveries.tenantId);
  const reminders = new Map<string, Date>();
  for (const { tenantId, key } of rows) {
    if (tenantId === null || key === null) {
      continue;
    }
    const remindedAt = new Date(key.slice(reminderKey(tenantId, "").length));
    if (!Number.isNaN(remindedAt.getTime())) {
      reminders.set(tenantId, remindedAt);
    }
  }
  return reminders;
}

/** The parcels that moved since the last reminder; none while it is too soon for another. */
function parcelsToRemind(
  parcels: readonly UnpaidParcel[],
  lastReminderAt: Date | undefined,
  now: Date,
): UnpaidParcel[] {
  const elapsedInMs =
    lastReminderAt === undefined ? null : now.getTime() - lastReminderAt.getTime();
  if (elapsedInMs !== null && elapsedInMs < PAYMENT_REMINDER_INTERVAL_IN_MS) {
    return [];
  }
  const since = lastReminderAt?.getTime() ?? now.getTime() - FIRST_REMINDER_LOOKBACK_IN_MS;
  return parcels.filter(
    ({ remindAt }) => remindAt.getTime() > since && remindAt.getTime() <= now.getTime(),
  );
}

/**
 * Reminds each reseller of the parcels sent or delivered whose supplier was not paid: when the
 * parcel leaves, when it arrives and a week later. Parcels that moved together share one notice,
 * and a reseller gets at most one a day, so a backlog never arrives as a flood.
 *
 * @returns How many deliveries were new (each member, each channel).
 */
export async function queueSupplierPaymentReminders(
  database: Database,
  input: { now: Date; tenantId?: string | undefined },
): Promise<number> {
  const parcels = await listUnpaidParcels(database, input);
  const parcelsByTenant = new Map<string, UnpaidParcel[]>();
  for (const parcel of parcels) {
    const owed = parcelsByTenant.get(parcel.tenantId) ?? [];
    owed.push(parcel);
    parcelsByTenant.set(parcel.tenantId, owed);
  }
  const reminders = await lastReminders(database, [...parcelsByTenant.keys()]);
  let queued = 0;
  for (const [tenantId, owed] of parcelsByTenant) {
    const [first, ...others] = parcelsToRemind(owed, reminders.get(tenantId), input.now);
    if (first === undefined) {
      continue;
    }
    queued += await notifyWorkspace(database, {
      tenantId,
      event: EVENT,
      dedupeKey: reminderKey(tenantId, input.now.toISOString()),
      content: supplierPaymentsDueContent({
        first: { ...first, supplierName: clipText(first.supplierName, 80) },
        parcels: others.length + 1,
      }),
    });
  }
  return queued;
}
