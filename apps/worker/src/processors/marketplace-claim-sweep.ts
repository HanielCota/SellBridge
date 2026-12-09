import type { Database } from "@sellbridge/database";
import {
  listClaimSweepStores,
  listExpiredClaimSweepStores,
} from "@sellbridge/database/repositories";
import type { ClaimSearchFilter, StoreCredentials } from "@sellbridge/marketplaces";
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
}

/**
 * The run is daily; a little more than a day back covers a run that started late. Open claims
 * are read whatever their age, so the first run also picks up claims of orders already sold.
 */
const RECENT_WINDOW_MILLISECONDS = 26 * 60 * 60 * 1000;
/** Most claims read per store and run: the rest wait for the next run or a notification. */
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
  const open = await searchStoreClaims(dependencies, row, credentials, { status: "opened" });
  if (open === null) {
    return ["failed"];
  }
  const updatedAfter = new Date(now.getTime() - RECENT_WINDOW_MILLISECONDS);
  const recent = await searchStoreClaims(dependencies, row, credentials, { updatedAfter });
  const claimIds = [...new Set([...open, ...(recent ?? [])])].slice(0, MAX_CLAIMS_PER_STORE);
  const run = {
    dependencies,
    marketplace: "mercado_livre" as const,
    store: { id: row.id, tenantId: row.tenantId },
    credentials,
  };
  const outcomes: ClaimOutcome[] = recent === null ? ["failed"] : [];
  for (const claimId of claimIds) {
    try {
      outcomes.push(await syncStoreClaim(run, claimId));
    } catch (error) {
      logger.warn("claim.sweep_claim_failed", { storeConnectionId: row.id, claimId, error });
      outcomes.push("failed");
    }
  }
  return outcomes;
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
