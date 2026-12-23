import { manualSaleSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import {
  cancelManualSale,
  recordManualSale,
  searchManualSaleProducts,
  soldBeforeProducts,
} from "./manual-sale.server";

const MAX_SEARCH_LENGTH = 100;
const MAX_SEARCH_PAGE = 50;

export const searchManualSaleProductsFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      query: z.string().trim().max(MAX_SEARCH_LENGTH),
      page: z.number().int().min(1).max(MAX_SEARCH_PAGE).default(1),
    }),
  )
  .handler(({ context, data }) =>
    searchManualSaleProducts(context.tenantId, data.query, data.page),
  );

export const soldBeforeProductsFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(({ context }) => soldBeforeProducts(context.tenantId));

export const recordManualSaleFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(manualSaleSchema)
  .handler(({ context, data }) => recordManualSale(context.tenantId, data));

export const cancelManualSaleFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderId: z.uuid() }))
  .handler(({ context, data }) => cancelManualSale(context.tenantId, data.orderId));
