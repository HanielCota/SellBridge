import { listingAiPhotoPositionSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import {
  listingAiDraftsForTenant,
  requestListingAiDraftForTenant,
  startAutomaticListingAiPhotosForTenant,
} from "./listing-ai.server";

export const getListingAiDrafts = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) => listingAiDraftsForTenant(context.tenantId, data.productId));

export const requestListingAiPhoto = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid(), position: listingAiPhotoPositionSchema }))
  .handler(async ({ context, data }) =>
    requestListingAiDraftForTenant(context.tenantId, { ...data, kind: "photo" }),
  );

export const requestListingAiDescription = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) =>
    requestListingAiDraftForTenant(context.tenantId, { ...data, kind: "description", position: 0 }),
  );

export const startAutomaticListingAiPhotos = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) =>
    startAutomaticListingAiPhotosForTenant(context.tenantId, data.productId),
  );
