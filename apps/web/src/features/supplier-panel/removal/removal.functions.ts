import { createServerFn } from "@tanstack/react-start";
import { supplierPanelMiddleware } from "@/lib/server/middleware";
import { removalTargetSchema, removedListSchema } from "./removal.schemas";
import {
  loadRemovalImpact,
  loadRemovedGroups,
  writeRemoval,
  writeRemovalRestore,
} from "./removal.server";

/** What a delete would pause and leave pending, for the confirmation to spell out. */
export const supplierPanelRemovalImpact = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(removalTargetSchema)
  .handler(async ({ data }) => await loadRemovalImpact(data));

/** Allowed even to a switched-off supplier: taking products out never puts anything on sale. */
export const supplierPanelRemoveProduct = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(removalTargetSchema)
  .handler(async ({ data }) => await writeRemoval(data));

/** Brings it back off sale; the supplier switches it on when it can sell it again. */
export const supplierPanelRestoreProduct = createServerFn({ method: "POST" })
  .middleware([supplierPanelMiddleware])
  .validator(removalTargetSchema)
  .handler(async ({ data }) => {
    await writeRemovalRestore(data);
    return { ok: true };
  });

export const supplierPanelListRemoved = createServerFn({ method: "GET" })
  .middleware([supplierPanelMiddleware])
  .validator(removedListSchema)
  .handler(async ({ data }) => await loadRemovedGroups(data));
