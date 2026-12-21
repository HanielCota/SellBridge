import {
  countStoreConnectionProblems,
  listStoreConnectionsOverview,
} from "@sellbridge/database/repositories";
import { MARKETPLACE_LABELS } from "@sellbridge/marketplaces";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";
import {
  connectionsPageRequestSchema,
  connectionsSearchSchema,
  ordersWindowStart,
  PLATFORM_MARKETPLACES,
} from "./connections";
import { platformCard } from "./connections.server";

const PAGE_SIZE = 25;

/**
 * `/admin/conexoes`: SellBridge's link with each marketplace, read from what is already stored
 * (no call to the marketplace). Error texts are for the people who fix them, so only roles with
 * `audit.view` (admins) read it, checked on every call.
 */
export const adminGetPlatformConnections = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .handler(async () => {
    const now = new Date();
    return Promise.all(PLATFORM_MARKETPLACES.map((marketplace) => platformCard(marketplace, now)));
  });

/** Every customer's stores, problems first, with the count of problems for the chosen channel. */
export const adminListStoreConnections = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(connectionsPageRequestSchema)
  .handler(async ({ data }) => {
    const page = await listStoreConnectionsOverview(database, {
      marketplace: data.marketplace,
      onlyProblems: data.problems,
      cursor: data.cursor,
      limit: PAGE_SIZE,
      ordersSince: ordersWindowStart(new Date()),
    });
    return {
      items: page.items.map((store) => ({
        ...store,
        marketplaceLabel: MARKETPLACE_LABELS[store.marketplace],
      })),
      nextCursor: page.nextCursor,
    };
  });

export const adminCountStoreConnectionProblems = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(connectionsSearchSchema.pick({ marketplace: true }))
  .handler(async ({ data }) => await countStoreConnectionProblems(database, data.marketplace));
