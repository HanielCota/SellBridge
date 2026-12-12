import type { Database } from "../client.ts";
import { sql } from "drizzle-orm";

export async function lockPartnerIdentity<Result>(
  database: Database,
  student: { subject: string; email: string },
  decide: () => Promise<Result>,
): Promise<Result> {
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`set local lock_timeout = '20s'`);
    // Every request takes the subject lock before the email lock.
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext('partner-account-subject'), hashtext(${student.subject}))`,
    );
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtext('partner-account-email'), hashtext(${student.email}))`,
    );
    return decide();
  });
}
