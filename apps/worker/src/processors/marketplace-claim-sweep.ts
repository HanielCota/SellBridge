import type { Database } from "@sellbridge/database";
import {
  listClaimSweepWork,
  queueClaimSweepWork,
  settleClaimSweepWork,
} from "@sellbridge/database/repositories/marketplace-claim-sweep";
import {
  listClaimSweepStores,
  listExpiredClaimSweepStores,
} from "@sellbridge/database/repositories";
import {
  isFinalMarketplaceAnswer,
  type ClaimSearchFilter,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { decryptStoreCredentials, handleStoreAuthError } from "../lib/store-access.ts";
import { claimSweepFailureReason } from "./claim-sweep-failure.ts";
import { type ClaimSync, type NoticeReaders, syncStoreClaim } from "./marketplace-notice.ts";

export interface ClaimSweepDependencies {
  database: Database;
  cipher: TokenCipher;
  acquireRateLimit: (key: string) => Promise<void>;
  readers: Pick<NoticeReaders, "readClaim" | "readShipmentOrders">;
  searchClaims: (store: StoreCredentials, filter: ClaimSearchFilter) => Promise<string[]>;
  now?: () => Date;
  /** Most claim details read per store and run; defaults to `MAX_CLAIMS_PER_STORE`. */
  maxClaimsPerStore?: number;
}

/**
 * A new store starts with a little more than a day of changes. Later runs start from the
 * previous successful search, overlapping to cover updates still becoming visible.
 */
const RECENT_WINDOW_MILLISECONDS = 26 * 60 * 60 * 1000;
const RECENT_OVERLAP_MILLISECONDS = 2 * 60 * 60 * 1000;
const CLAIM_RETRY_MILLISECONDS = 60 * 60 * 1000;
/** Most claim details read per store and run: discovery keeps the rest in the database. */
const MAX_CLAIMS_PER_STORE = 200;

const EXPIRED_ACCESS_REASON =
  "A loja ficou de fora da leitura de reclamações porque a chave de acesso do Mercado Livre venceu e não foi renovada. Se continuar, o lojista precisa conectar a loja de novo em Lojas.";

type StoreRow = Awaited<ReturnType<typeof listClaimSweepStores>>[number];
type ClaimOutcome = ClaimSync | "failed";

async function reportStoreFailure(
  dependencies: ClaimSweepDependencies,
  row: StoreRow,
  error: unknown,
  step: "credentials" | "open" | "recent",
): Promise<void> {
  logger.warn("claim.sweep_store_failed", {
    tenantId: row.tenantId,
    storeConnectionId: row.id,
    step,
    reason: claimSweepFailureReason(error),
    error,
  });
  await handleStoreAuthError(
    dependencies.database,
    { id: row.id, accessTokenEnc: row.accessTokenEnc },
    error,
  );
}

async function searchStoreClaims(
  dependencies: ClaimSweepDependencies,
  row: StoreRow,
  credentials: StoreCredentials,
  filter: ClaimSearchFilter,
): Promise<string[] | null> {
  try {
    return await dependencies.searchClaims(credentials, filter);
  } catch (error) {
    await reportStoreFailure(dependencies, row, error, "status" in filter ? "open" : "recent");
    return null;
  }
}

async function discoverStoreClaims(
  dependencies: ClaimSweepDependencies,
  row: StoreRow,
  credentials: StoreCredentials,
  now: Date,
): Promise<boolean> {
  const updatedAfter = new Date(
    row.claimSweepSearchedAt === null
      ? now.getTime() - RECENT_WINDOW_MILLISECONDS
      : row.claimSweepSearchedAt.getTime() - RECENT_OVERLAP_MILLISECONDS,
  );
  const recent = await searchStoreClaims(dependencies, row, credentials, { updatedAfter });
  const open = await searchStoreClaims(dependencies, row, credentials, { status: "opened" });
  await queueClaimSweepWork(dependencies.database, {
    storeId: row.id,
    claimIds: [...new Set([...(recent ?? []), ...(open ?? [])])],
    now,
    recentSearchSucceeded: recent !== null,
  });
  return recent !== null && open !== null;
}

async function readQueuedClaims(
  run: Parameters<typeof syncStoreClaim>[0],
  now: Date,
  limit: number,
): Promise<ClaimOutcome[]> {
  const { database } = run.dependencies;
  const work = await listClaimSweepWork(database, {
    storeId: run.store.id,
    now,
    limit,
  });
  const outcomes: ClaimOutcome[] = [];
  for (const item of work) {
    let outcome: ClaimOutcome;
    let retryAt: Date | null = null;
    try {
      outcome = await syncStoreClaim(run, item.externalClaimId);
    } catch (error) {
      logger.warn("claim.sweep_claim_failed", {
        storeConnectionId: run.store.id,
        claimId: item.externalClaimId,
        error,
      });
      outcome = "failed";
      if (!isFinalMarketplaceAnswer(error)) {
        retryAt = new Date(now.getTime() + CLAIM_RETRY_MILLISECONDS);
      }
    }
    await settleClaimSweepWork(database, item, retryAt);
    outcomes.push(outcome);
  }
  return outcomes;
}

async function sweepStore(
  dependencies: ClaimSweepDependencies,
  row: StoreRow,
  now: Date,
): Promise<ClaimOutcome[]> {
  if (row.accessTokenEnc === null) {
    return [];
  }
  let credentials: StoreCredentials;
  try {
    credentials = decryptStoreCredentials(dependencies.cipher, {
      externalShopId: row.externalShopId,
      accessTokenEnc: row.accessTokenEnc,
    });
  } catch (error) {
    await reportStoreFailure(dependencies, row, error, "credentials");
    return ["failed"];
  }
  const discovered = await discoverStoreClaims(dependencies, row, credentials, now);
  const outcomes = await readQueuedClaims(
    {
      dependencies,
      marketplace: "mercado_livre",
      store: { id: row.id, tenantId: row.tenantId },
      credentials,
    },
    now,
    dependencies.maxClaimsPerStore ?? MAX_CLAIMS_PER_STORE,
  );
  return discovered ? outcomes : ["failed", ...outcomes];
}

/**
 * Safety net for claim notifications: once a day, every connected Mercado Livre store's open
 * claims and the ones updated since the last run are read again and stored.
 */
export function createClaimSweepProcessor(dependencies: ClaimSweepDependencies) {
  return async function processClaimSweep() {
    const now = (dependencies.now ?? (() => new Date()))();
    const stores = await listClaimSweepStores(dependencies.database);
    // The token refresh run renews every 10 minutes: an expired token here is a renewal that failed.
    const skipped = await listExpiredClaimSweepStores(dependencies.database, now);
    for (const store of skipped) {
      logger.warn("claim.sweep_store_skipped", {
        storeConnectionId: store.id,
        tenantId: store.tenantId,
        reason: EXPIRED_ACCESS_REASON,
      });
    }
    const outcomes: ClaimOutcome[] = [];
    // One store at a time: each claim costs the store a few marketplace calls.
    for (const row of stores) {
      outcomes.push(...(await sweepStore(dependencies, row, now)));
    }
    const summary = {
      stores: stores.length,
      skipped: skipped.length,
      saved: outcomes.filter((outcome) => outcome === "saved").length,
      outsideSellBridge: outcomes.filter((outcome) => outcome === "outside_sellbridge").length,
      failed: outcomes.filter((outcome) => outcome === "failed").length,
    };
    logger.info("claim.sweep_run", summary);
    return summary;
  };
}
