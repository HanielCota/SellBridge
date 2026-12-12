import type { Database } from "../client.ts";
import { sql } from "drizzle-orm";

export async function pingDatabase(database: Database): Promise<boolean> {
  await database.execute(sql`select 1`);
  return true;
}
