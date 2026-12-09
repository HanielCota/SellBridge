import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { mercadoLivreSizeChartCreations } from "../schema/index.ts";
import { createTestDatabase } from "../testing/fixtures.ts";
import {
  recordMercadoLivreSizeChart,
  releaseMercadoLivreSizeChart,
  reserveMercadoLivreSizeChart,
} from "./mercado-livre-size-charts.ts";

it("shares a durable size chart reservation across independent connections", async () => {
  const first = createTestDatabase();
  const second = createTestDatabase();
  const key = randomUUID();
  try {
    const claims = await Promise.all([
      reserveMercadoLivreSizeChart(first, key),
      reserveMercadoLivreSizeChart(second, key),
    ]);
    expect(claims.map(({ state }) => state).toSorted()).toEqual(["reserved", "uncertain"]);
    expect(await reserveMercadoLivreSizeChart(second, key)).toEqual({ state: "uncertain" });

    await releaseMercadoLivreSizeChart(first, key);
    expect(await reserveMercadoLivreSizeChart(second, key)).toEqual({ state: "reserved" });
    await recordMercadoLivreSizeChart(second, key, "900");
    await releaseMercadoLivreSizeChart(first, key);
    expect(await reserveMercadoLivreSizeChart(first, key)).toEqual({
      state: "created",
      chartId: "900",
    });
  } finally {
    await first
      .delete(mercadoLivreSizeChartCreations)
      .where(eq(mercadoLivreSizeChartCreations.key, key));
    await Promise.all([first.$client.end(), second.$client.end()]);
  }
});
