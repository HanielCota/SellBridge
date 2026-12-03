import { schema } from "@sellbridge/database";
import { findConnectionsExpiringBefore } from "@sellbridge/database/repositories";
import { marketplaceAuthError } from "@sellbridge/marketplaces";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { handleStoreAuthError } from "./store-access.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
});

afterAll(async () => {
  await tenants.cleanup();
  await database.$client.end();
});

async function rowOf(storeId: string) {
  return database.query.storeConnections.findFirst({
    where: eq(schema.storeConnections.id, storeId),
  });
}

describe("handleStoreAuthError", () => {
  it("ignores errors that are not about credentials", async () => {
    const store = await createTestStore(environment, tenants.first);

    const outcome = await handleStoreAuthError(database, store, new Error("timeout"));

    expect(outcome).toBe("none");
    expect((await rowOf(store.id))?.status).toBe("connected");
  });

  it("hands a refused store with a refresh token to the next renewal instead of expiring it", async () => {
    const store = await createTestStore(environment, tenants.first);
    const refusedAt = new Date();

    const outcome = await handleStoreAuthError(database, store, marketplaceAuthError(), refusedAt);

    expect(outcome).toBe("renewing");
    const row = await rowOf(store.id);
    expect(row?.status).toBe("connected");
    expect(row?.expiresAt?.getTime()).toBe(refusedAt.getTime());
    const dueForRenewal = await findConnectionsExpiringBefore(
      database,
      new Date(refusedAt.getTime() + 60_000),
    );
    expect(dueForRenewal.map((connection) => connection.id)).toContain(store.id);
  });

  it("expires a refused store that has no refresh token", async () => {
    const store = await createTestStore(environment, tenants.first);
    await database
      .update(schema.storeConnections)
      .set({ refreshTokenEnc: null })
      .where(eq(schema.storeConnections.id, store.id));

    const outcome = await handleStoreAuthError(database, store, marketplaceAuthError());

    expect(outcome).toBe("expired");
    expect((await rowOf(store.id))?.status).toBe("expired");
  });

  it("never touches a store reconnected after the refused call started", async () => {
    const store = await createTestStore(environment, tenants.first);
    const staleCall = { id: store.id, accessTokenEnc: store.accessTokenEnc };
    // The seller reconnects: a new token is saved while a long sync still holds the old one.
    await database
      .update(schema.storeConnections)
      .set({ accessTokenEnc: "enc-token-novo" })
      .where(eq(schema.storeConnections.id, store.id));

    const outcome = await handleStoreAuthError(database, staleCall, marketplaceAuthError());

    expect(outcome).toBe("none");
    const row = await rowOf(store.id);
    expect(row?.status).toBe("connected");
    expect(row?.expiresAt?.getTime()).toBe(store.expiresAt?.getTime());
  });
});
