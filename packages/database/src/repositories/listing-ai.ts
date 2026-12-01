import { and, eq, gte, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listingAiGenerations as generations, storeConnections } from "../schema/index.ts";

type Generation = typeof generations.$inferInsert;
type GenerationRequest = Pick<
  Generation,
  "storeId" | "storeName" | "marketplace" | "publicationId" | "sourceHash" | "step" | "model"
>;
export type ListingAiGenerationResult = Pick<
  Generation,
  | "description"
  | "image"
  | "imageMimeType"
  | "inputTokens"
  | "textOutputTokens"
  | "imageOutputTokens"
  | "costUsdNanos"
>;

export async function reserveListingAiGeneration(database: Database, request: GenerationRequest) {
  const [reservation] = await database
    .insert(generations)
    .values(request)
    .onConflictDoNothing()
    .returning({ id: generations.id });

  return reservation?.id;
}

export function findListingAiGenerations(
  database: Database,
  scope: Pick<GenerationRequest, "storeId" | "publicationId" | "sourceHash">,
) {
  return database
    .select({
      id: generations.id,
      step: generations.step,
      description: generations.description,
      imageDigest: sql<string | null>`md5(${generations.image})`,
    })
    .from(generations)
    .where(
      and(
        eq(generations.storeId, scope.storeId),
        eq(generations.publicationId, scope.publicationId),
        eq(generations.sourceHash, scope.sourceHash),
      ),
    );
}

export async function saveListingAiGeneration(
  database: Database,
  id: string,
  result: ListingAiGenerationResult,
): Promise<void> {
  await database.update(generations).set(result).where(eq(generations.id, id));
}

export async function findListingAiImage(database: Database, id: string) {
  const [row] = await database
    .select({ image: generations.image, mimeType: generations.imageMimeType })
    .from(generations)
    .where(eq(generations.id, id));
  return row;
}

export function listingAiCostsByStore(database: Database, since: Date) {
  const storeName = sql<string>`coalesce(${storeConnections.shopName}, max(${generations.storeName}))`;
  const descriptionCost = sql`sum(${generations.costUsdNanos}) filter (where ${generations.step} = 0)`;
  const imageCost = sql`sum(${generations.costUsdNanos}) filter (where ${generations.step} > 0)`;

  return database
    .select({
      storeId: generations.storeId,
      storeName,
      marketplace: generations.marketplace,
      publications: sql<number>`count(distinct ${generations.publicationId})`.mapWith(Number),
      descriptionCostUsdNanos: sql<number>`coalesce(${descriptionCost}, 0)`.mapWith(Number),
      imageCostUsdNanos: sql<number>`coalesce(${imageCost}, 0)`.mapWith(Number),
      unmeasuredRequests:
        sql<number>`count(*) filter (where ${generations.costUsdNanos} is null)`.mapWith(Number),
      measuredRequests: sql<number>`count(${generations.costUsdNanos})`.mapWith(Number),
    })
    .from(generations)
    .leftJoin(storeConnections, eq(storeConnections.id, generations.storeId))
    .where(gte(generations.createdAt, since))
    .groupBy(generations.storeId, generations.marketplace, storeConnections.shopName)
    .orderBy(sql`coalesce(sum(${generations.costUsdNanos}), 0) desc`, generations.storeId);
}
