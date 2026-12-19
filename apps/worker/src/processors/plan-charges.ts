import type { Database } from "@sellbridge/database";
import {
  listBillingCustomers,
  savePlanCharges,
  type PlanChargeRow,
} from "@sellbridge/database/repositories";
import { readPlanCharges, type AsaasSettings } from "@sellbridge/payments/asaas";
import { logger } from "@sellbridge/shared/logger";
import { brazilDay } from "@sellbridge/shared/brazil-time";

/** The job's name on the supplier payments queue, which already runs one job at a time. */
export const PLAN_CHARGES_JOB = "read-plan-charges";
export const PLAN_CHARGES_EVERY_IN_MS = 60 * 60 * 1000;

/**
 * Charges created in the last 90 days: a card fee is confirmed days after it is created and a
 * refund can come weeks later, so each round reads them again until they settle.
 */
const LOOKBACK_IN_MS = 90 * 24 * 60 * 60 * 1000;
/** 20 pages of 100 charges: about 20 of Asaas's 25,000 calls per 12 hours, each hour. */
const MAX_CHARGE_PAGES = 20;

export interface PlanChargesDependencies {
  readonly database: Database;
  /** Null while Asaas is off: the job then does nothing. */
  readonly settings: AsaasSettings | null;
  readonly fetchImplementation?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => Date;
}

export interface PlanChargesRound {
  chargesRead: number;
  complete: boolean;
  saved: number;
}

/**
 * The hourly read of what the plans brought in: every charge SellBridge's own Asaas account
 * created in the last 90 days, kept when its payer is a reseller's billing account.
 */
export function createPlanChargesProcessor(dependencies: PlanChargesDependencies) {
  return async function readPlanChargesRound(): Promise<PlanChargesRound | null> {
    const settings = dependencies.settings;
    if (settings === null) {
      return null;
    }
    const now = dependencies.now?.() ?? new Date();
    const [customers, read] = await Promise.all([
      listBillingCustomers(dependencies.database),
      readPlanCharges(
        {
          fetchImplementation: dependencies.fetchImplementation ?? fetch,
          baseUrl: settings.apiUrl,
        },
        {
          apiKey: settings.apiKey,
          createdSince: brazilDay(new Date(now.getTime() - LOOKBACK_IN_MS)),
          maxPages: MAX_CHARGE_PAGES,
        },
      ),
    ]);
    if (!read.complete) {
      logger.warn("asaas.plan_charges_incomplete", {
        reason:
          "A leitura dos planos pagos parou no limite de páginas; os mais antigos ficaram de fora.",
        chargesRead: read.charges.length,
      });
    }
    const tenantByCustomer = new Map(customers.map((item) => [item.customerId, item.tenantId]));
    const rows: PlanChargeRow[] = [];
    for (const charge of read.charges) {
      const tenantId = tenantByCustomer.get(charge.customerId);
      if (tenantId === undefined) {
        continue;
      }
      rows.push({
        chargeId: charge.chargeId,
        tenantId,
        status: charge.status,
        valueCents: charge.valueCents,
        netValueCents: charge.netValueCents,
        dueDate: charge.dueDate,
        paidOn: charge.paidOn,
        readAt: now,
      });
    }
    await savePlanCharges(dependencies.database, rows);
    const result = {
      chargesRead: read.charges.length,
      complete: read.complete,
      saved: rows.length,
    };
    logger.info("asaas.plan_charges_round", { ...result });
    return result;
  };
}
