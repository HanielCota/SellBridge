import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../client.ts";
import { mercadoLivreSizeChartCreations as creations } from "../schema/index.ts";

type Reservation = { state: "reserved" | "uncertain" } | { state: "created"; chartId: string };

/** At most one worker becomes eligible to send the POST, even across restarts. */
export async function reserveMercadoLivreSizeChart(
  database: Database,
  key: string,
): Promise<Reservation> {
  const [inserted] = await database
    .insert(creations)
    .values({ key })
    .onConflictDoNothing()
    .returning({ key: creations.key });
  if (inserted !== undefined) {
    return { state: "reserved" };
  }

  const [existing] = await database
    .select({ chartId: creations.chartId })
    .from(creations)
    .where(eq(creations.key, key));
  return existing?.chartId == null
    ? { state: "uncertain" }
    : { state: "created", chartId: existing.chartId };
}

export async function recordMercadoLivreSizeChart(
  database: Database,
  key: string,
  chartId: string,
): Promise<void> {
  await database.update(creations).set({ chartId }).where(eq(creations.key, key));
}

/** Only a confirmed refusal permits the next worker to try creating the chart. */
export async function releaseMercadoLivreSizeChart(database: Database, key: string): Promise<void> {
  await database.delete(creations).where(and(eq(creations.key, key), isNull(creations.chartId)));
}
