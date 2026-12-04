import { removeListingOffMarketplace } from "@sellbridge/database/repositories/listing-removal";
import { logger } from "@sellbridge/shared/logger";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";

/**
 * "Remover publicação": takes the listing out of the stores where it is off the marketplace, so
 * the product can be published there again. Live stores are kept.
 */
export const removeListingOffMarketplaceFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid() }))
  .handler(async ({ context, data }) => {
    const result = await removeListingOffMarketplace(database, context.tenantId, data.listingId);
    logger.info("listing.removed_off_marketplace", {
      tenantId: context.tenantId,
      listingId: data.listingId,
      removedTargets: result.removedTargets,
      listingRemoved: result.listingRemoved,
    });
    return result;
  });
