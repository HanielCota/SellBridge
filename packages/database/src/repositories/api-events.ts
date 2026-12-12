import type { ApiEventData, ApiEventType } from "@sellbridge/shared/public-api";
import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import { apiEvents, webhookDeliveries, webhookEndpoints } from "../schema/index.ts";

export interface ApiEventRecord {
  id: string;
  sequence: number;
  type: string;
  data: unknown;
  createdAt: Date;
}

type ApiEventInput<TType extends ApiEventType> = {
  tenantId: string;
  type: TType;
  data: ApiEventData<TType>;
};

/**
 * Records an event and queues one delivery per webhook endpoint subscribed to it. Pass the
 * transaction that made the change, so the event exists exactly when the change does.
 */
export async function recordApiEvent<TType extends ApiEventType>(
  executor: DatabaseExecutor,
  event: ApiEventInput<TType>,
): Promise<string> {
  if ("$client" in executor) {
    return await executor.transaction((transaction) => insertApiEvent(transaction, event));
  }
  return await insertApiEvent(executor, event);
}

async function insertApiEvent<TType extends ApiEventType>(
  executor: Transaction,
  event: ApiEventInput<TType>,
): Promise<string> {
  // The insert trigger serializes sequence assignment through commit within each tenant.
  const [created] = await executor
    .insert(apiEvents)
    .values({
      tenantId: event.tenantId,
      type: event.type,
      data: event.data,
      createdAt: sql`clock_timestamp()`,
    })
    .returning({ id: apiEvents.id });
  if (!created) {
    throw new Error("Não foi possível gravar o evento");
  }
  await executor.execute(sql`
    insert into ${webhookDeliveries} (tenant_id, endpoint_id, event_id)
    select ${webhookEndpoints.tenantId}, ${webhookEndpoints.id}, ${created.id}::uuid
    from ${webhookEndpoints}
    where ${webhookEndpoints.tenantId} = ${event.tenantId}
      and ${webhookEndpoints.disabledAt} is null
      and (cardinality(${webhookEndpoints.eventTypes}) = 0
        or ${event.type} = any(${webhookEndpoints.eventTypes}))
    on conflict do nothing
  `);
  return created.id;
}

/** Events after `afterSequence`, oldest first: a client keeps the last sequence it read. */
export async function listApiEvents(
  database: Database,
  tenantId: string,
  query: { afterSequence: number; limit: number; types?: readonly string[] | undefined },
): Promise<ApiEventRecord[]> {
  const conditions = [
    eq(apiEvents.tenantId, tenantId),
    gt(apiEvents.sequence, query.afterSequence),
  ];
  if (query.types && query.types.length > 0) {
    conditions.push(inArray(apiEvents.type, [...query.types]));
  }
  return database
    .select({
      id: apiEvents.id,
      sequence: apiEvents.sequence,
      type: apiEvents.type,
      data: apiEvents.data,
      createdAt: apiEvents.createdAt,
    })
    .from(apiEvents)
    .where(and(...conditions))
    .orderBy(asc(apiEvents.sequence))
    .limit(query.limit);
}

/** Events (and their deliveries) are kept for a while, then pruned by the worker. */
/** Rows deleted per statement: each delete stays short instead of locking a month at once. */
const PRUNE_BATCH_SIZE = 5000;
/**
 * A run stops here; anything left waits for the next hourly run. 200 batches is 1 000 000 events
 * an hour: at 20 (100 000 an hour) a few hundred thousand orders a day outgrew the pruning.
 */
const PRUNE_MAX_BATCHES = 200;

export async function pruneApiEvents(database: Database, before: Date): Promise<number> {
  let total = 0;
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    const expired = database
      .select({ id: apiEvents.id })
      .from(apiEvents)
      .where(lt(apiEvents.createdAt, before))
      .limit(PRUNE_BATCH_SIZE);
    const deleted = await database
      .delete(apiEvents)
      .where(inArray(apiEvents.id, expired))
      .returning({ id: apiEvents.id });
    total += deleted.length;
    if (deleted.length < PRUNE_BATCH_SIZE) {
      return total;
    }
  }
  return total;
}
