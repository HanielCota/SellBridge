import { listingAiDraftCostsByReseller } from "@sellbridge/database/repositories";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";

const LAST_30_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export const getListingAiCosts = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .handler(() => listingAiDraftCostsByReseller(database, new Date(Date.now() - LAST_30_DAYS_MS)));
