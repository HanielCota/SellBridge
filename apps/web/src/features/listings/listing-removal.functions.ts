import { MAX_LISTING_BATCH } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import { deleteListingsForTenant, undoListingDeletionForTenant } from "./listing-removal.server";

const listingIdsSchema = z.object({
  listingIds: z.array(z.uuid()).min(1).max(MAX_LISTING_BATCH),
});

/** "Excluir": one publication or a selection. */
export const deleteListingsFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(listingIdsSchema)
  .handler(async ({ context, data }) => deleteListingsForTenant(context.tenantId, data.listingIds));

/** "Desfazer": brings back publications whose deletion has not reached the marketplace yet. */
export const undoListingDeletionFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(listingIdsSchema)
  .handler(async ({ context, data }) =>
    undoListingDeletionForTenant(context.tenantId, data.listingIds),
  );
