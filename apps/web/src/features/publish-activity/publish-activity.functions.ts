import { getPublishActivity } from "@sellbridge/database/repositories";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";

const publishActivityInputSchema = z.object({
  /** The round start the screen already showed, so its finished publications still count. */
  since: z.iso.datetime().nullable(),
});

/** The reseller's publications of the current round, for the floating progress button. */
export const getPublishActivityFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(publishActivityInputSchema)
  .handler(async ({ context, data }) => {
    const now = new Date();
    const since = data.since === null ? null : new Date(data.since);
    const knownStart = since !== null && since <= now ? since : null;
    const activity = await getPublishActivity(database, context.tenantId, knownStart, now);
    return {
      going: activity.going,
      waitingForCover: activity.waitingForCover,
      published: activity.published,
      failed: activity.failed,
      roundStartedAt: activity.roundStartedAt?.toISOString() ?? null,
    };
  });
