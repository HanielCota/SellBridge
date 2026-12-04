import { getCustomer, listingAiDraftCostsByReseller } from "@sellbridge/database/repositories";
import { customerIdSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";

const LAST_30_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function last30Days(): Date {
  return new Date(Date.now() - LAST_30_DAYS_MS);
}

export const getListingAiCosts = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .handler(() => listingAiDraftCostsByReseller(database, last30Days()));

/**
 * One customer's AI spend in the last 30 days. `hasReseller` is false for an account with no
 * reseller profile; `cost` is null when the reseller used no AI in the period.
 */
export const getCustomerListingAiCost = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .validator(customerIdSchema)
  .handler(async ({ data }) => {
    const customer = await getCustomer(database, data.userId);
    if (customer === null || customer.tenantId === null || customer.tenantId === "") {
      return { hasReseller: false, cost: null };
    }
    const rows = await listingAiDraftCostsByReseller(database, last30Days(), customer.tenantId);
    return { hasReseller: true, cost: rows[0] ?? null };
  });
