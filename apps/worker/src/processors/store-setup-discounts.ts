import type { Database } from "@sellbridge/database/client";
import {
  claimStoreSetupDiscount,
  findAuthorizedSetupStore,
  findDueStoreSetupDiscounts,
  finishStoreSetupDiscount,
  getStoreSetupTargets,
  saveStoreSetupDiscountId,
  type DeveloperStoreSetup,
} from "@sellbridge/database/repositories";
import {
  storedStoreSetupPlanSchema,
  storeSetupDiscountWindow,
} from "@sellbridge/shared/developer-api";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { isRetryableError, shopeeShopDiscounts, type ShopeeConfig } from "@sellbridge/marketplaces";
import { handleStoreAuthError, resolveStoreCredentials } from "../lib/store-access.ts";
import {
  DISCOUNT_WAIT_LIMIT_MS,
  discountItemsOf,
  discountOutcome,
} from "./store-setup-discount-rules.ts";

const WAIT_MS = 2 * 60_000;
const RETRY_MS = 5 * 60_000;
const LEASE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 4;
/** The name the reseller sees in the Seller Centre's discount list. */
const DISCOUNT_NAME = "Desconto da loja";

interface Dependencies {
  database: Database;
  cipher: TokenCipher;
  config: ShopeeConfig;
}

type Store = NonNullable<Awaited<ReturnType<typeof findAuthorizedSetupStore>>>;
type Credentials = NonNullable<ReturnType<typeof resolveStoreCredentials>>;

function fail(database: Database, setup: DeveloperStoreSetup, code: string) {
  return finishStoreSetupDiscount(database, setup, {
    discountState: "failed",
    discountError: code,
    discountRetryAt: null,
  });
}

function waitForProducts(database: Database, setup: DeveloperStoreSetup) {
  const startedAt = setup.approvedAt?.getTime() ?? Date.now();
  if (Date.now() - startedAt > DISCOUNT_WAIT_LIMIT_MS) {
    return fail(database, setup, "products_not_published");
  }
  return finishStoreSetupDiscount(
    database,
    setup,
    {
      discountState: "queued",
      discountError: null,
      discountRetryAt: new Date(Date.now() + WAIT_MS),
    },
    false,
  );
}

async function existingOrNewDiscount(
  { database, config }: Dependencies,
  setup: DeveloperStoreSetup,
  credentials: Credentials,
) {
  if (setup.discountId !== null) {
    return setup.discountId;
  }
  const discountId = await shopeeShopDiscounts(config).create(credentials, {
    name: DISCOUNT_NAME,
    ...storeSetupDiscountWindow(new Date()),
  });
  await saveStoreSetupDiscountId(database, setup, discountId);
  return discountId;
}

async function sendDiscount(
  dependencies: Dependencies,
  setup: DeveloperStoreSetup,
  store: Store,
  input: { itemIds: number[]; discountPercent: number },
) {
  const { database, cipher, config } = dependencies;
  try {
    const credentials = resolveStoreCredentials(cipher, store);
    if (!credentials) {
      return fail(database, setup, "store_authorization_unavailable");
    }
    const discounts = shopeeShopDiscounts(config);
    const items = await discounts.planItems(credentials, input.itemIds, input.discountPercent);
    if (items.length === 0) {
      return fail(database, setup, "no_discountable_items");
    }
    const discountId = await existingOrNewDiscount(dependencies, setup, credentials);
    const { added, failures } = await discounts.addItems(credentials, discountId, items);
    if (failures.length > 0) {
      logger.warn("store_setup.discount_items_refused", { setupId: setup.id, failures });
    }
    const outcome = discountOutcome(added, failures);
    return finishStoreSetupDiscount(database, setup, {
      discountState: outcome.state,
      discountError: outcome.error,
      discountRetryAt: null,
    });
  } catch (error) {
    logger.warn("store_setup.discount_failed", { error, setupId: setup.id });
    const access = await handleStoreAuthError(database, store, error);
    if (
      (isRetryableError(error) || access === "renewing") &&
      setup.discountAttempts + 1 < MAX_ATTEMPTS
    ) {
      return finishStoreSetupDiscount(database, setup, {
        discountState: "queued",
        discountError: null,
        discountRetryAt: new Date(Date.now() + RETRY_MS),
      });
    }
    return fail(
      database,
      setup,
      access === "expired" ? "store_authorization_unavailable" : "shopee_discount_failed",
    );
  }
}

async function processDiscount(dependencies: Dependencies, setup: DeveloperStoreSetup) {
  const { database } = dependencies;
  const parsed = storedStoreSetupPlanSchema.safeParse(setup.plan);
  if (!parsed.success || !parsed.data.promotion) {
    return fail(database, setup, "invalid_promotion");
  }
  const products = discountItemsOf(await getStoreSetupTargets(database, setup));
  if (products.kind === "wait") {
    return waitForProducts(database, setup);
  }
  if (products.itemIds.length === 0) {
    return fail(database, setup, "nothing_published");
  }
  const store = await findAuthorizedSetupStore(database, setup);
  if (!store) {
    return fail(database, setup, "store_authorization_unavailable");
  }
  await sendDiscount(dependencies, setup, store, {
    itemIds: products.itemIds,
    discountPercent: parsed.data.promotion.discountPercent,
  });
}

/** Creates the shop discount of each setup with a promotion once its products are live. */
export async function processStoreSetupDiscounts(
  database: Database,
  cipher: TokenCipher,
  config: ShopeeConfig,
) {
  for (const candidate of await findDueStoreSetupDiscounts(database, new Date())) {
    const now = new Date();
    const setup = await claimStoreSetupDiscount(
      database,
      candidate.id,
      now,
      new Date(now.getTime() + LEASE_MS),
    );
    if (setup) {
      await processDiscount({ database, cipher, config }, setup);
    }
  }
}
