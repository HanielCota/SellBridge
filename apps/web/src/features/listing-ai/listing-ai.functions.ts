import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import {
  listingAiDraftsForTenant,
  requestListingAiCoverForTenant,
  startAutomaticListingAiDraftsForTenant,
} from "./listing-ai.server";

export const getListingAiDrafts = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) => listingAiDraftsForTenant(context.tenantId, data.productId));

export const requestListingAiCover = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) =>
    requestListingAiCoverForTenant(context.tenantId, data.productId),
  );

export const startAutomaticListingAiDrafts = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) =>
    startAutomaticListingAiDraftsForTenant(context.tenantId, data.productId),
  );
