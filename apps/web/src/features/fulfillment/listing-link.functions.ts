import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import { linkOrderItem } from "./listing-link.server";

export const linkOrderItemFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderItemId: z.uuid(), productId: z.uuid() }))
  .handler(({ context, data }) => linkOrderItem(context.tenantId, data));
