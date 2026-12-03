import {
  PLATFORM_FEE_PROBLEM_VERDICTS,
  type FeeCheckGroup,
  type PlatformFeeVerdict,
} from "@sellbridge/shared/platform-fee-check";
import type { ShipmentPaymentStatus } from "@sellbridge/shared/shipment-payments";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
  sum,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orders,
  orderShipments,
  platformFeeChecks,
  shipmentPayments,
  suppliers,
} from "../schema/index.ts";

/** Payments whose money was taken: paid, given back, or disputed on the card. */
const TAKEN_STATUSES = ["approved", "refunded", "charged_back"] as const;

const takenAsaasPayment = and(
  eq(shipmentPayments.provider, "asaas"),
  inArray(shipmentPayments.status, [...TAKEN_STATUSES]),
  isNotNull(shipmentPayments.providerPaymentId),
  isNotNull(shipmentPayments.paidAt),
);

/** A paid Asaas parcel the hourly job checks, with what it found last time. */
export interface FeeCheckCandidate {
  id: string;
  supplierId: string;
  status: ShipmentPaymentStatus;
  platformFeeCents: number;
  providerPaymentId: string;
  paidAt: Date;
  /** The last check's row; null before the first one. */
  current: FeeCheckState | null;
}

/** What the job found about one parcel's share. */
export interface FeeCheckState {
  verdict: PlatformFeeVerdict;
  asaasSplitId: string | null;
  splitStatus: string | null;
  splitCancellationReason: string | null;
  receivedFeeCents: number | null;
  splitCreditDate: string | null;
  flaggedAt: Date | null;
}

/**
 * One page of the paid Asaas parcels, by id, for the hourly 4% check.
 *
 * @param input.limit - The page size, between 1 and 1000.
 */
export async function listFeeCheckCandidates(
  database: Database,
  input: { afterId: string | null; limit: number },
): Promise<FeeCheckCandidate[]> {
  const rows = await database
    .select({
      id: shipmentPayments.id,
      supplierId: shipmentPayments.supplierId,
      status: shipmentPayments.status,
      platformFeeCents: shipmentPayments.platformFeeCents,
      providerPaymentId: sql<string>`${shipmentPayments.providerPaymentId}`,
      paidAt: sql<Date>`${shipmentPayments.paidAt}`.mapWith(shipmentPayments.paidAt),
      verdict: platformFeeChecks.verdict,
      asaasSplitId: platformFeeChecks.asaasSplitId,
      splitStatus: platformFeeChecks.splitStatus,
      splitCancellationReason: platformFeeChecks.splitCancellationReason,
      receivedFeeCents: platformFeeChecks.receivedFeeCents,
      splitCreditDate: platformFeeChecks.splitCreditDate,
      flaggedAt: platformFeeChecks.flaggedAt,
    })
    .from(shipmentPayments)
    .leftJoin(platformFeeChecks, eq(platformFeeChecks.shipmentPaymentId, shipmentPayments.id))
    .where(
      and(
        takenAsaasPayment,
        input.afterId === null ? undefined : gt(shipmentPayments.id, input.afterId),
      ),
    )
    .orderBy(asc(shipmentPayments.id))
    .limit(input.limit);
  return rows.map(({ verdict, ...row }) => ({
    id: row.id,
    supplierId: row.supplierId,
    status: row.status,
    platformFeeCents: row.platformFeeCents,
    providerPaymentId: row.providerPaymentId,
    paidAt: row.paidAt,
    current:
      verdict === null
        ? null
        : {
            verdict,
            asaasSplitId: row.asaasSplitId,
            splitStatus: row.splitStatus,
            splitCancellationReason: row.splitCancellationReason,
            receivedFeeCents: row.receivedFeeCents,
            splitCreditDate: row.splitCreditDate,
            flaggedAt: row.flaggedAt,
          },
  }));
}

/** Writes what the job found, one row per parcel, in one statement. */
export async function saveFeeChecks(
  database: Database,
  rows: readonly (FeeCheckState & { shipmentPaymentId: string; foundAt: Date })[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await database
    .insert(platformFeeChecks)
    .values([...rows])
    .onConflictDoUpdate({
      target: platformFeeChecks.shipmentPaymentId,
      set: {
        verdict: sql`excluded.verdict`,
        asaasSplitId: sql`excluded.asaas_split_id`,
        splitStatus: sql`excluded.split_status`,
        splitCancellationReason: sql`excluded.split_cancellation_reason`,
        receivedFeeCents: sql`excluded.received_fee_cents`,
        splitCreditDate: sql`excluded.split_credit_date`,
        foundAt: sql`excluded.found_at`,
        flaggedAt: sql`excluded.flagged_at`,
      },
    });
}

interface PaidPeriod {
  /** Inclusive start, by the day the reseller paid. */
  from: Date;
  /** Exclusive end. */
  to: Date;
}

function paidIn(period: PaidPeriod): SQL | undefined {
  return and(
    takenAsaasPayment,
    gte(shipmentPayments.paidAt, period.from),
    lt(shipmentPayments.paidAt, period.to),
  );
}

/** One supplier's parcels of a period that share a status and a verdict, added up. */
export interface SupplierFeeCheckGroup extends FeeCheckGroup {
  supplierId: string;
  supplierName: string;
}

const creditedSplit = sql<boolean>`coalesce(${platformFeeChecks.splitStatus} = 'DONE', false)`;

const centsSum = (column: SQL | typeof shipmentPayments.amountCents) =>
  sql`coalesce(${sum(column)}, 0)`.mapWith(Number);

/**
 * The period's paid Asaas parcels added up by supplier, payment status and verdict: a few rows
 * per supplier, whatever the number of parcels.
 */
export async function listFeeCheckGroups(
  database: Database,
  period: PaidPeriod,
): Promise<SupplierFeeCheckGroup[]> {
  return database
    .select({
      supplierId: shipmentPayments.supplierId,
      supplierName: suppliers.name,
      status: shipmentPayments.status,
      verdict: platformFeeChecks.verdict,
      parcelCount: count(),
      amountCents: centsSum(shipmentPayments.amountCents),
      platformFeeCents: centsSum(sql`${shipmentPayments.platformFeeCents}`),
      receivedFeeCents: centsSum(sql`${platformFeeChecks.receivedFeeCents}`),
      credited: creditedSplit,
    })
    .from(shipmentPayments)
    .innerJoin(suppliers, eq(suppliers.id, shipmentPayments.supplierId))
    .leftJoin(platformFeeChecks, eq(platformFeeChecks.shipmentPaymentId, shipmentPayments.id))
    .where(paidIn(period))
    .groupBy(
      shipmentPayments.supplierId,
      suppliers.name,
      shipmentPayments.status,
      platformFeeChecks.verdict,
      creditedSplit,
    );
}

/** One parcel of the 4% check, as the admin page lists it. */
export interface FeeCheckParcel {
  id: string;
  externalOrderId: string;
  paidAt: Date;
  status: ShipmentPaymentStatus;
  paymentMethod: string | null;
  amountCents: number;
  platformFeeCents: number;
  verdict: PlatformFeeVerdict | null;
  receivedFeeCents: number | null;
  splitCancellationReason: string | null;
  splitCreditDate: string | null;
}

/** Where the next page starts: right after this parcel. */
export interface FeeCheckCursor {
  paidAt: Date;
  id: string;
}

function afterCursor(cursor: FeeCheckCursor | null): SQL | undefined {
  if (cursor === null) {
    return undefined;
  }
  return or(
    lt(shipmentPayments.paidAt, cursor.paidAt),
    and(eq(shipmentPayments.paidAt, cursor.paidAt), lt(shipmentPayments.id, cursor.id)),
  );
}

/**
 * One page of a supplier's paid Asaas parcels in a period, newest payment first.
 *
 * @param input.onlyProblems - Only the parcels whose share the team must look at.
 * @param input.limit - The page size, between 1 and 100.
 */
export async function listFeeCheckParcels(
  database: Database,
  input: PaidPeriod & {
    supplierId: string;
    onlyProblems: boolean;
    cursor: FeeCheckCursor | null;
    limit: number;
  },
): Promise<FeeCheckParcel[]> {
  return database
    .select({
      id: shipmentPayments.id,
      externalOrderId: orders.externalOrderId,
      paidAt: sql<Date>`${shipmentPayments.paidAt}`.mapWith(shipmentPayments.paidAt),
      status: shipmentPayments.status,
      paymentMethod: shipmentPayments.paymentMethod,
      amountCents: shipmentPayments.amountCents,
      platformFeeCents: shipmentPayments.platformFeeCents,
      verdict: platformFeeChecks.verdict,
      receivedFeeCents: platformFeeChecks.receivedFeeCents,
      splitCancellationReason: platformFeeChecks.splitCancellationReason,
      splitCreditDate: platformFeeChecks.splitCreditDate,
    })
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .leftJoin(platformFeeChecks, eq(platformFeeChecks.shipmentPaymentId, shipmentPayments.id))
    .where(
      and(
        eq(shipmentPayments.supplierId, input.supplierId),
        paidIn(input),
        input.onlyProblems
          ? inArray(platformFeeChecks.verdict, [...PLATFORM_FEE_PROBLEM_VERDICTS])
          : undefined,
        afterCursor(input.cursor),
      ),
    )
    .orderBy(desc(shipmentPayments.paidAt), desc(shipmentPayments.id))
    .limit(input.limit);
}
