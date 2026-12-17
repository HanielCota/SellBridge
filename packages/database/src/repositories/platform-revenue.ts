import {
  NEAR_FREE_SALE_LIMIT,
  SUBSCRIBED_BILLING_STATUSES,
} from "@sellbridge/shared/platform-revenue";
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
  isNull,
  lte,
  notInArray,
  or,
  sql,
  sum,
} from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  billingAccounts,
  billingCourtesies,
  orders,
  organization,
  planCharges,
} from "../schema/index.ts";
import { isCountedOrder, saleDate } from "./sql/counted-orders.ts";
import { timestampOf } from "./sql/raw-values.ts";

/** Calendar days, both included (`YYYY-MM-DD`, Brasília). */
interface DayRange {
  fromDate: string;
  toDate: string;
}

/** Every reseller with an Asaas payer, to tell its plan charges apart from anything else. */
export async function listBillingCustomers(database: Database) {
  const rows = await database
    .select({ tenantId: billingAccounts.tenantId, customerId: billingAccounts.customerId })
    .from(billingAccounts)
    .where(isNotNull(billingAccounts.customerId));
  return rows.flatMap((row) =>
    row.customerId === null ? [] : [{ tenantId: row.tenantId, customerId: row.customerId }],
  );
}

export interface PlanChargeRow {
  chargeId: string;
  tenantId: string;
  status: string;
  valueCents: number;
  netValueCents: number | null;
  dueDate: string;
  paidOn: string | null;
  readAt: Date;
}

/** Stores the charges as Asaas shows them now: a refund clears a paid day read before. */
export async function savePlanCharges(
  database: Database,
  rows: readonly PlanChargeRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await database
    .insert(planCharges)
    .values([...rows])
    .onConflictDoUpdate({
      target: planCharges.chargeId,
      set: {
        tenantId: sql`excluded.tenant_id`,
        status: sql`excluded.status`,
        valueCents: sql`excluded.value_cents`,
        netValueCents: sql`case
          when excluded.value_cents = ${planCharges.valueCents}
          then coalesce(excluded.net_value_cents, ${planCharges.netValueCents})
          else excluded.net_value_cents
        end`,
        dueDate: sql`excluded.due_date`,
        paidOn: sql`excluded.paid_on`,
        readAt: sql`excluded.read_at`,
      },
    });
}

/**
 * The plan revenue by payment day, after known Asaas fees. A charge with no known
 * net value counts at its charged value.
 */
export async function sumPlanRevenue(database: Database, range: DayRange) {
  const [row] = await database
    .select({
      receivedCents: sum(sql`coalesce(${planCharges.netValueCents}, ${planCharges.valueCents})`),
      chargeCount: count(),
    })
    .from(planCharges)
    .where(and(gte(planCharges.paidOn, range.fromDate), lte(planCharges.paidOn, range.toDate)));
  return {
    receivedCents: Number(row?.receivedCents ?? 0),
    chargeCount: row?.chargeCount ?? 0,
  };
}

/** Accounts whose first monthly fee ever was paid during the days. */
export async function countNewSubscribers(database: Database, range: DayRange): Promise<number> {
  const [row] = await database
    .select({ total: count() })
    .from(billingAccounts)
    .where(
      and(
        gte(billingAccounts.firstPaidOn, range.fromDate),
        lte(billingAccounts.firstPaidOn, range.toDate),
      ),
    );
  return row?.total ?? 0;
}

const subscribed = inArray(billingAccounts.status, [...SUBSCRIBED_BILLING_STATUSES]);

export interface PlatformSubscriber {
  tenantId: string;
  tenantName: string;
  plan: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  periodEnd: Date | null;
  firstPaidOn: string | null;
}

/** Accounts paying a plan now, the newest subscriber first. */
export async function listSubscribers(
  database: Database,
  input: { limit: number },
): Promise<PlatformSubscriber[]> {
  return database
    .select({
      tenantId: billingAccounts.tenantId,
      tenantName: organization.name,
      plan: billingAccounts.plan,
      status: billingAccounts.status,
      cancelAtPeriodEnd: billingAccounts.cancelAtPeriodEnd,
      periodEnd: billingAccounts.periodEnd,
      firstPaidOn: billingAccounts.firstPaidOn,
    })
    .from(billingAccounts)
    .innerJoin(organization, eq(organization.id, billingAccounts.tenantId))
    .where(subscribed)
    .orderBy(sql`${billingAccounts.firstPaidOn} desc nulls last`, asc(organization.name))
    .limit(input.limit);
}

export async function countSubscribers(database: Database): Promise<number> {
  const [row] = await database.select({ total: count() }).from(billingAccounts).where(subscribed);
  return row?.total ?? 0;
}

export interface ResellerNearFreeLimit {
  tenantId: string;
  tenantName: string;
  salesUsed: number;
}

/**
 * Resellers with no paid plan and no courtesy in force that used at least `NEAR_FREE_SALE_LIMIT`
 * free sales, the most used first.
 */
export async function listResellersNearFreeLimit(
  database: Database,
  input: { now: Date; limit: number },
): Promise<ResellerNearFreeLimit[]> {
  const salesUsed = count();
  const notPaying = or(
    isNull(billingAccounts.status),
    notInArray(billingAccounts.status, [...SUBSCRIBED_BILLING_STATUSES]),
  );
  const noCourtesy = or(
    isNull(billingCourtesies.tenantId),
    and(isNotNull(billingCourtesies.expiresAt), lte(billingCourtesies.expiresAt, input.now)),
  );
  return database
    .select({ tenantId: orders.tenantId, tenantName: organization.name, salesUsed })
    .from(orders)
    .innerJoin(organization, eq(organization.id, orders.tenantId))
    .leftJoin(billingAccounts, eq(billingAccounts.tenantId, orders.tenantId))
    .leftJoin(billingCourtesies, eq(billingCourtesies.tenantId, orders.tenantId))
    .where(and(isNotNull(orders.freeSaleSlot), notPaying, noCourtesy))
    .groupBy(orders.tenantId, organization.name)
    .having(gt(salesUsed, NEAR_FREE_SALE_LIMIT - 1))
    .orderBy(desc(salesUsed), asc(organization.name))
    .limit(input.limit);
}

export interface ResellerSales {
  /** What the buyers paid for the resellers' sales, in cents. */
  totalCents: number;
  orderCount: number;
  /** Resellers with at least one sale. */
  resellerCount: number;
}

/**
 * The resellers' sales in the window (exclusive end), by the day each was paid, counted the way
 * the team report counts them: a sale cancelled only after the window still counts in it.
 */
export async function sumResellerSales(
  database: Database,
  window: { from: Date; to: Date },
): Promise<ResellerSales> {
  const day = saleDate(orders.paidAt, orders.orderedAt);
  const [row] = await database
    .select({
      totalCents: sum(orders.totalCents),
      orderCount: count(),
      resellerCount: sql`count(distinct ${orders.tenantId})`.mapWith(Number),
    })
    .from(orders)
    .where(
      and(
        sql`${day} >= ${timestampOf(window.from)}`,
        sql`${day} < ${timestampOf(window.to)}`,
        or(
          isCountedOrder(orders.status),
          sql`coalesce(${orders.reversedAt} >= ${timestampOf(window.to)}, false)`,
        ),
      ),
    );
  return {
    totalCents: Number(row?.totalCents ?? 0),
    orderCount: row?.orderCount ?? 0,
    resellerCount: row?.resellerCount ?? 0,
  };
}
