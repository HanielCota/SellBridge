import { eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listingAiGenerations as generations } from "../schema/index.ts";

/** Photos made by the automatic pilot of 01/12; listings published then may still point here. */
export async function findListingAiImage(database: Database, id: string) {
  const [row] = await database
    .select({ image: generations.image, mimeType: generations.imageMimeType })
    .from(generations)
    .where(eq(generations.id, id));
  return row;
}
