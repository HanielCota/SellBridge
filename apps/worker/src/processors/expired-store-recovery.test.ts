import { schema } from "@sellbridge/database";
import { MOCK_REVOKED_REFRESH_TOKEN } from "@sellbridge/marketplaces/testing";
import type { StoreOrderCatchUpJob } from "@sellbridge/shared/queues";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { recoverExpiredStores } from "./expired-store-recovery.ts";

const environment = createWorkerTestEnvironment();
const { database, connectors, cipher } = environment;
let tenants: Awaited<ReturnType<typeof createTestTenants>>;

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
});

afterAll(async () => {
  await tenants.cleanup();
  await database.$client.end();
});

async function expiredStore(refreshToken?: string) {
  const store = await createTestStore(environment, tenants.first);
  await database
    .update(schema.storeConnections)
    .set({
      status: "expired",
      lastError: "A loja perdeu a conexão com o SellBridge.",
      ...(refreshToken === undefined ? {} : { refreshTokenEnc: cipher.encrypt(refreshToken) }),
    })
    .where(eq(schema.storeConnections.id, store.id));
  return store;
}

async function rowOf(storeId: string) {
  return database.query.storeConnections.findFirst({
    where: eq(schema.storeConnections.id, storeId),
  });
}

function run() {
  const requestCatchUp = vi.fn<(job: StoreOrderCatchUpJob) => Promise<void>>(async () => {});
  const now = new Date("2026-12-02T12:00:00Z");
  const done = recoverExpiredStores({
    database,
    connectors,
    cipher,
    requestCatchUp,
    now: () => now,
  });
  return { done, requestCatchUp, now };
}

describe("recoverExpiredStores", () => {
  it("connects again an expired store whose refresh token still works and reads its missed sales", async () => {
    const store = await expiredStore();

    const { done, requestCatchUp, now } = run();
    await done;

    const row = await rowOf(store.id);
    expect(row?.status).toBe("connected");
    expect(row?.lastError).toBeNull();
    expect(row?.accessTokenEnc).not.toBe(store.accessTokenEnc);
    const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(requestCatchUp).toHaveBeenCalledWith({
      storeConnectionId: store.id,
      since: new Date(Math.max(store.connectedAt.getTime(), since.getTime())).toISOString(),
    });
  });

  it("leaves a store whose refresh token is refused as it was, without reading its sales", async () => {
    const store = await expiredStore(MOCK_REVOKED_REFRESH_TOKEN);

    const { done, requestCatchUp } = run();
    await done;

    const row = await rowOf(store.id);
    expect(row?.status).toBe("expired");
    expect(row?.lastError).toBe("A loja perdeu a conexão com o SellBridge.");
    expect(requestCatchUp).not.toHaveBeenCalledWith(
      expect.objectContaining({ storeConnectionId: store.id }),
    );
  });

  it("never touches a connected or disconnected store", async () => {
    const connected = await createTestStore(environment, tenants.first);
    const disconnected = await createTestStore(environment, tenants.first, "disconnected");

    const { done } = run();
    await done;

    expect((await rowOf(connected.id))?.accessTokenEnc).toBe(connected.accessTokenEnc);
    expect((await rowOf(disconnected.id))?.status).toBe("disconnected");
  });
});
