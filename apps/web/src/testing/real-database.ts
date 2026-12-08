import { createTestDatabase } from "@sellbridge/database/testing";

/**
 * The test Postgres (DATABASE_URL, migrated) in place of `@/lib/server/database`, for the
 * `*.server.test.ts` files that check what is stored instead of which repository was called:
 * `vi.mock("@/lib/server/database", () => import("@/testing/real-database"))`.
 */
export const database = createTestDatabase();
