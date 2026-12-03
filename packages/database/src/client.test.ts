import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "./client.ts";

loadRootEnvironmentFile();
const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl === undefined) {
  throw new Error("DATABASE_URL is required for the database integration tests");
}
const pools: Database[] = [];

function pool(options: Parameters<typeof createDatabase>[1]): Database {
  if (databaseUrl === undefined) {
    throw new Error("DATABASE_URL is required for the database integration tests");
  }
  const created = createDatabase(databaseUrl, { maxConnections: 1, ...options });
  pools.push(created);
  return created;
}

async function statementTimeoutOf(database: Database): Promise<unknown> {
  const [row] = await database.execute(sql`show statement_timeout`);
  return row?.["statement_timeout"];
}

afterAll(async () => {
  await Promise.all(pools.map(async (created) => created.$client.end()));
});

// Regression (production audit 01/12): connections had no statement limit, so a query stuck on a
// lock held one of the pool's ten connections until the process restarted.
describe("statement time limit", () => {
  it("limits every statement to one minute by default", async () => {
    const database = pool({});

    const timeout = await statementTimeoutOf(database);

    expect(timeout).toBe("1min");
  });

  it("cancels a statement that runs past the limit", async () => {
    const database = pool({ statementTimeoutInMs: 100 });

    const slow = database.execute(sql`select pg_sleep(1)`);

    await expect(slow).rejects.toMatchObject({ cause: { code: "57014" } });
  });

  it("runs without a limit when the timeout is 0", async () => {
    const database = pool({ statementTimeoutInMs: 0 });

    const timeout = await statementTimeoutOf(database);

    expect(timeout).toBe("0");
  });

  it("refuses a negative timeout", () => {
    expect(() => pool({ statementTimeoutInMs: -1 })).toThrow("Invalid statement timeout: -1 ms");
  });
});
