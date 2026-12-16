import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import { adsWithoutProduct, linkOrderItem, linkOrderItems } from "./listing-link.server";
import { searchLinkProducts, suggestLinkProducts } from "./link-products.server";
import { MAX_LINK_BATCH_SIZE } from "./link-products";

const MAX_SEARCH_LENGTH = 100;
const MAX_SEARCH_PAGE = 50;
const MAX_TITLE_LENGTH = 300;

export const adsWithoutProductQueryKey = ["ads-without-product"] as const;

export const linkOrderItemFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderItemId: z.uuid(), productId: z.uuid() }))
  .handler(({ context, data }) => linkOrderItem(context.tenantId, data));

export const linkOrderItemsFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      links: z
        .array(z.object({ orderItemId: z.uuid(), productId: z.uuid() }))
        .min(1)
        .max(MAX_LINK_BATCH_SIZE)
        .refine(
          (links) => new Set(links.map((link) => link.orderItemId)).size === links.length,
          "Cada item da venda só pode ser ligado a um produto.",
        ),
    }),
  )
  .handler(({ context, data }) => linkOrderItems(context.tenantId, data.links));

export const searchLinkProductsFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      query: z.string().trim().max(MAX_SEARCH_LENGTH),
      page: z.number().int().min(1).max(MAX_SEARCH_PAGE).default(1),
    }),
  )
  .handler(({ context, data }) => searchLinkProducts(context.tenantId, data.query, data.page));

export const suggestLinkProductsFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      titles: z
        .array(z.string().trim().min(1).max(MAX_TITLE_LENGTH))
        .min(1)
        .max(MAX_LINK_BATCH_SIZE),
    }),
  )
  .handler(({ context, data }) => suggestLinkProducts(context.tenantId, data.titles));

export const adsWithoutProductFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(({ context }) => adsWithoutProduct(context.tenantId));
