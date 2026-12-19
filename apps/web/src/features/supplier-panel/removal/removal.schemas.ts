import { paginationSchema } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** A product of its own or a whole colour and size grid, exactly one of the two. */
export const removalTargetSchema = z.union([
  z.object({ supplierId: z.uuid(), productId: z.uuid() }).strict(),
  z.object({ supplierId: z.uuid(), modelId: z.uuid() }).strict(),
]);

export const removedListSchema = paginationSchema.extend({ supplierId: z.uuid() });
