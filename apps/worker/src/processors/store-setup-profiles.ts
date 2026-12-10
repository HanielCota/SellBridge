import type { Database } from "@sellbridge/database/client";
import {
  claimStoreSetupProfile,
  findAuthorizedSetupStore,
  findDueStoreSetupProfiles,
  findLojaProntaLogin,
  finishStoreSetupProfile,
  isLatestStoreSetupProfile,
  type DeveloperStoreSetup,
} from "@sellbridge/database/repositories";
import {
  storedStoreSetupPlanSchema,
  type StoreSetupProfile,
} from "@sellbridge/shared/developer-api";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import {
  isRetryableError,
  updateShopeeShopProfile,
  type ShopeeConfig,
} from "@sellbridge/marketplaces";
import { handleStoreAuthError, resolveStoreCredentials } from "../lib/store-access.ts";

const RETRY_MS = 5 * 60_000;
const LEASE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 4;

interface Dependencies {
  database: Database;
  cipher: TokenCipher;
  config: ShopeeConfig;
}

type Store = NonNullable<Awaited<ReturnType<typeof findAuthorizedSetupStore>>>;

function fail(database: Database, setup: DeveloperStoreSetup, code: string) {
  return finishStoreSetupProfile(database, setup, {
    profileState: "failed",
    profileError: code,
    profileRetryAt: null,
  });
}

async function sendProfile(
  { database, cipher, config }: Dependencies,
  setup: DeveloperStoreSetup,
  store: Store,
  profile: StoreSetupProfile,
) {
  let shopName: string;
  try {
    const credentials = resolveStoreCredentials(cipher, store);
    if (!credentials) {
      return fail(database, setup, "store_authorization_unavailable");
    }
    shopName = await updateShopeeShopProfile(config, credentials, profile);
  } catch (error) {
    logger.warn("store_setup.profile_update_failed", { error, setupId: setup.id });
    const access = await handleStoreAuthError(database, store, error);
    if (
      (isRetryableError(error) || access === "renewing") &&
      setup.profileAttempts + 1 < MAX_ATTEMPTS
    ) {
      return finishStoreSetupProfile(database, setup, {
        profileState: "queued",
        profileError: null,
        profileRetryAt: new Date(Date.now() + RETRY_MS),
      });
    }
    return fail(
      database,
      setup,
      access === "expired" ? "store_authorization_unavailable" : "shopee_profile_update_failed",
    );
  }
  return finishStoreSetupProfile(
    database,
    setup,
    {
      profileState: "completed",
      profileError: null,
      profileRetryAt: null,
    },
    shopName,
  );
}

async function processProfile(dependencies: Dependencies, setup: DeveloperStoreSetup) {
  const { database } = dependencies;
  const parsed = storedStoreSetupPlanSchema.safeParse(setup.plan);
  if (!parsed.success || !parsed.data.profile) {
    return fail(database, setup, "invalid_profile");
  }
  const [store, link] = await Promise.all([
    findAuthorizedSetupStore(database, setup),
    findLojaProntaLogin(database, parsed.data.subject),
  ]);
  if (
    !store ||
    !link ||
    link.userId !== setup.approvedBy ||
    link.tenantId !== setup.tenantId ||
    !link.emailVerified
  ) {
    return fail(database, setup, "store_authorization_unavailable");
  }
  if (!(await isLatestStoreSetupProfile(database, setup))) {
    return fail(database, setup, "profile_superseded");
  }
  await sendProfile(dependencies, setup, store, parsed.data.profile);
}

export async function processStoreSetupProfiles(
  database: Database,
  cipher: TokenCipher,
  config: ShopeeConfig,
) {
  for (const candidate of await findDueStoreSetupProfiles(database, new Date())) {
    const now = new Date();
    const setup = await claimStoreSetupProfile(
      database,
      candidate,
      now,
      new Date(now.getTime() + LEASE_MS),
    );
    if (setup) {
      await processProfile({ database, cipher, config }, setup);
    }
  }
}
