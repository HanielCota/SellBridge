import type { Transaction } from "@sellbridge/database/client";
import {
  addStoreSupplier,
  assertStoresSellSupplier,
  findLatestAcceptedTermsVersion,
  findPublishAuthorizedAt,
  findReplayedStoreSetup,
  getSellableProductModel,
  hasRunningAutomaticSetup,
  insertAutomaticStoreSetup,
  listConnectedShopeeShops,
  lockAutomaticStoreSetup,
  resolveDeveloperSupplierChoices,
  type DeveloperStoreSetup,
} from "@sellbridge/database/repositories";
import type { StoreSetupPlan } from "@sellbridge/shared/developer-api";
import { isAppError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import {
  mergeShopeeAttributeAnswers,
  shopeeAttributeAnswersSchema,
  type ShopeeAttributeAnswer,
} from "@sellbridge/shared/shopee-attributes";
import {
  requireLinkedStudent,
  type PartnerCaller,
} from "@/features/partner-accounts/partner-consents.server";
import { enqueuePartnerEvent } from "@/features/partner-webhooks/enqueue.server";
import { ApiProblemError } from "@/features/public-api/problem";
import { database } from "@/lib/server/database";
import { productGridEnabled } from "@/lib/server/product-grid-switch";
import { enqueueTargets } from "@/features/listings/publish-listing.server";
import { checkPickupAddressAfterChange } from "@/features/stores/pickup-address.server";
import type { LooseSetupPlan } from "./loose-setup-groups";
import { persistPublication, preparePublications } from "./store-setup-approval.server";

const SETUP_LIFETIME_MS = 24 * 60 * 60 * 1000;
const NO_STOCK = "no_stock";

export interface AutomaticSetupRequest {
  plan: StoreSetupPlan;
  developerApiKeyId: string;
  caller: PartnerCaller;
  keyExpiresAt: Date;
  idempotencyKey: string;
  fingerprint: string;
  now: Date;
}

export interface AutomaticSetupProduct {
  productId: string;
  status: "queued" | "skipped";
  code: typeof NO_STOCK | null;
}

export interface AutomaticSetupResult {
  setupId: string;
  status: "queued";
  products: AutomaticSetupProduct[];
}

/** Answers for the Shopee attributes of each product, filled without a review screen. */
export type FillShopeeAttributes = (input: {
  tenantId: string;
  storeId: string;
  products: { productId: string; title: string; description: string }[];
}) => Promise<Map<string, ShopeeAttributeAnswer[]>>;

export interface AutomaticSetupSteps {
  fillAttributes: FillShopeeAttributes;
  isValidLogo: (
    logo: NonNullable<NonNullable<StoreSetupPlan["profile"]>["logo"]>,
  ) => Promise<boolean>;
  /** Groups the planned loose products with their sizes and colours in stock. */
  groupLooseProducts: (
    supplierId: string,
    plannedIds: readonly string[],
  ) => Promise<LooseSetupPlan>;
}

function problem(status: number, code: ApiProblemError["problem"]["code"], detail: string) {
  return new ApiProblemError({ status, code, detail });
}

function resultOf(setup: DeveloperStoreSetup): AutomaticSetupResult {
  const skipped = new Set(setup.skippedProductIds);
  return {
    setupId: setup.id,
    status: "queued",
    products: setup.plan.products.map(({ productId }) =>
      skipped.has(productId)
        ? { productId, status: "skipped", code: NO_STOCK }
        : { productId, status: "queued", code: null },
    ),
  };
}

async function requireOnlyShop(organizationId: string) {
  const shops = await listConnectedShopeeShops(database, organizationId);
  const [shop] = shops;
  if (shop === undefined) {
    throw problem(412, "no_connected_shop", "A aluna ainda não ligou a loja Shopee.");
  }
  if (shops.length > 1) {
    throw problem(409, "ambiguous_shop", "Há mais de uma loja Shopee ligada a esta conta.");
  }
  return shop;
}

async function requireReady(plan: StoreSetupPlan, caller: PartnerCaller) {
  const owner = await requireLinkedStudent(plan.subject, caller);
  if ((await findLatestAcceptedTermsVersion(database, owner.userId)) !== TERMS_VERSION) {
    throw problem(
      412,
      "terms_not_accepted",
      "A aluna ainda não aceitou os termos atuais. Chame POST /accounts/{subject}/consents.",
    );
  }
  if ((await findPublishAuthorizedAt(database, owner.organizationId)) === null) {
    throw problem(
      412,
      "publish_authorization_missing",
      "A aluna ainda não autorizou a publicação. Chame POST /accounts/{subject}/consents.",
    );
  }
  const shop = await requireOnlyShop(owner.organizationId);
  return { owner, shop };
}

/** Products in stock go on; products without stock are skipped, never an error. */
async function splitByStock(plan: StoreSetupPlan) {
  const ids = plan.products.map(({ productId }) => productId);
  const choices = await resolveDeveloperSupplierChoices(database, plan.supplierId, ids);
  if (
    choices.length !== ids.length ||
    choices.some(
      ({ requestedId, product }) =>
        requestedId !== product.id || (product.hasVariations && !productGridEnabled()),
    )
  ) {
    throw validationError("Selecione os produtos na lista atual de escolhas do fornecedor.");
  }
  const inStock = choices.filter(({ product }) => product.stock > 0);
  if (inStock.length === 0) {
    throw problem(422, "nothing_to_publish", "Nenhum produto do modelo tem estoque agora.");
  }
  const kept = new Set(inStock.map(({ product }) => product.id));
  return {
    published: plan.products.filter(({ productId }) => kept.has(productId)),
    skippedIds: ids.filter((id) => !kept.has(id)),
    descriptions: new Map(
      choices.map(({ product }) => [product.id, product.description.slice(0, 2500)]),
    ),
    variationIds: choices
      .filter(({ product }) => product.hasVariations)
      .map(({ requestedId }) => requestedId),
  };
}

/** Loose sizes and colours of the planned products, joined into one item each. */
async function looseGroupsOf(
  steps: AutomaticSetupSteps,
  supplierId: string,
  split: Awaited<ReturnType<typeof splitByStock>>,
): Promise<LooseSetupPlan> {
  const variations = new Set(split.variationIds);
  const loose = split.published
    .map(({ productId }) => productId)
    .filter((productId) => !variations.has(productId));
  if (loose.length === 0) {
    return { groups: new Map(), followers: new Map() };
  }
  return await steps.groupLooseProducts(supplierId, loose);
}

async function withAnswers(
  steps: AutomaticSetupSteps,
  context: { tenantId: string; storeId: string },
  split: Awaited<ReturnType<typeof splitByStock>>,
) {
  let filled = new Map<string, ShopeeAttributeAnswer[]>();
  try {
    filled = await steps.fillAttributes({
      ...context,
      products: split.published.map((product) => ({
        productId: product.productId,
        title: product.title,
        description: split.descriptions.get(product.productId) ?? "",
      })),
    });
  } catch (error) {
    // Publication still runs: a missing attribute shows up as that product's failure.
    logger.warn("store_setup.automatic_attributes_failed", { error });
  }
  return split.published.map((product) => ({
    ...product,
    shopeeAttributeAnswers: shopeeAttributeAnswersSchema.parse(
      mergeShopeeAttributeAnswers(
        product.shopeeAttributeAnswers ?? [],
        filled.get(product.productId) ?? [],
      ),
    ),
  }));
}

async function enqueueSkipped(
  transaction: Transaction,
  setup: DeveloperStoreSetup,
  context: { organizationId: string; developerApiKeyId: string; total: number },
) {
  for (const productId of setup.skippedProductIds) {
    await enqueuePartnerEvent(
      transaction,
      {
        type: "setup.product_failed",
        subject: setup.plan.subject,
        organizationId: context.organizationId,
        data: {
          setupId: setup.id,
          productId,
          code: NO_STOCK,
          published: 0,
          failed: 0,
          total: context.total,
        },
      },
      context.developerApiKeyId,
    );
  }
}

/**
 * Creates an automatic store setup: no approval page, the only connected Shopee shop, AI-filled
 * attributes, products without stock skipped. Listing targets are committed with the setup and
 * queued on the existing publish worker. A repeat with the same Idempotency-Key answers the same.
 *
 * @throws {ApiProblemError} `subject_not_found`, `account_needs_support`,
 *   `owner_confirmation_required`, `terms_not_accepted`,
 *   `publish_authorization_missing`, `no_connected_shop`, `ambiguous_shop`, `setup_in_progress`
 *   or `nothing_to_publish`.
 */
export async function createAutomaticStoreSetup(
  request: AutomaticSetupRequest,
  steps: AutomaticSetupSteps,
): Promise<AutomaticSetupResult> {
  const replay = await replayAutomaticSetup(database, request);
  if (replay !== null) {
    return resultOf(replay);
  }
  const { plan } = request;
  const { owner, shop } = await requireReady(plan, request.caller);
  if (await hasRunningAutomaticSetup(database, owner.organizationId)) {
    const concurrentReplay = await replayAutomaticSetup(database, request);
    if (concurrentReplay !== null) {
      return resultOf(concurrentReplay);
    }
    throw setupInProgress();
  }
  const split = await splitByStock(plan);
  const logo = plan.profile?.logo;
  if (logo !== undefined && !(await steps.isValidLogo(logo))) {
    throw validationError("Envie um logo válido em formato PNG ou JPEG.");
  }
  const tenantId = owner.organizationId;
  const products = await withAnswers(steps, { tenantId, storeId: shop.storeId }, split);
  const models = new Map(
    await Promise.all(
      split.variationIds
        .filter((id) => products.some(({ productId }) => productId === id))
        .map(async (id) => [id, await getSellableProductModel(database, tenantId, id)] as const),
    ),
  );
  const loose = await looseGroupsOf(steps, plan.supplierId, split);
  // Two planned sizes of one item: the item is published once and both report its listing.
  const prepared = await preparePublications(
    { ...plan, products: products.filter(({ productId }) => !loose.followers.has(productId)) },
    { tenantId, storeId: shop.storeId },
    models,
    { checkStoreSuppliers: checkPlannedSupplier(plan.supplierId), looseGroups: loose.groups },
  );
  const storedPlan = {
    ...plan,
    products: plan.products.map(
      (product) => products.find(({ productId }) => productId === product.productId) ?? product,
    ),
  };

  const { setup, targetIds } = await commitAutomaticSetup(request, {
    tenantId,
    userId: owner.userId,
    storeId: shop.storeId,
    storedPlan,
    prepared,
    followers: loose.followers,
    skippedIds: split.skippedIds,
    total: products.length,
  });
  await startAutomaticSetup({ tenantId, storeId: shop.storeId, targetIds });
  return resultOf(setup);
}

/** After the commit: publishes, then checks the pickup address of the supplier just linked. */
async function startAutomaticSetup(input: {
  tenantId: string;
  storeId: string;
  targetIds: string[];
}): Promise<void> {
  if (input.targetIds.length > 0) {
    await enqueueTargets(input.tenantId, input.targetIds);
  }
  await checkPickupAddressAfterChange(input.storeId, input.tenantId);
}

function checkPlannedSupplier(supplierId: string) {
  // The shop association is checked after it is added in the setup transaction.
  return async (
    _tenantId: string,
    _storeIds: readonly string[],
    supplierIds: readonly string[],
  ) => {
    if (supplierIds.some((id) => id !== supplierId)) {
      throw validationError("Selecione apenas produtos do fornecedor escolhido.");
    }
  };
}

async function linkStoreSupplier(
  transaction: Transaction,
  input: Parameters<typeof addStoreSupplier>[1],
): Promise<void> {
  await addStoreSupplier(transaction, input);
  await assertStoresSellSupplier(
    transaction,
    input.tenantId,
    [input.storeConnectionId],
    input.supplierId,
  );
}

function setupInProgress() {
  return problem(409, "setup_in_progress", "Já existe uma montagem desta loja em andamento.");
}

function replayAutomaticSetup(
  executor: Parameters<typeof findReplayedStoreSetup>[0],
  request: AutomaticSetupRequest,
) {
  return findReplayedStoreSetup(executor, {
    keyId: request.developerApiKeyId,
    idempotencyKey: request.idempotencyKey,
    fingerprint: request.fingerprint,
  });
}

interface AutomaticSetupCommit {
  tenantId: string;
  userId: string;
  storeId: string;
  storedPlan: StoreSetupPlan;
  prepared: Awaited<ReturnType<typeof preparePublications>>;
  /** Planned products published inside another planned product's item. */
  followers: ReadonlyMap<string, string>;
  skippedIds: string[];
  total: number;
}

async function persistAutomaticPublications(transaction: Transaction, input: AutomaticSetupCommit) {
  await linkStoreSupplier(transaction, {
    tenantId: input.tenantId,
    storeConnectionId: input.storeId,
    supplierId: input.storedPlan.supplierId,
  });
  const publications: Awaited<ReturnType<typeof persistPublication>>[] = [];
  for (const item of input.prepared) {
    publications.push(await persistPublication(transaction, input.tenantId, input.storeId, item));
  }
  for (const [productId, leaderId] of input.followers) {
    const leader = publications.find((publication) => publication.productId === leaderId);
    if (leader !== undefined) {
      publications.push({ ...leader, productId });
    }
  }
  return publications;
}

async function commitAutomaticSetup(
  request: AutomaticSetupRequest,
  input: AutomaticSetupCommit,
): Promise<{ setup: DeveloperStoreSetup; targetIds: string[] }> {
  try {
    return await database.transaction(async (transaction) => {
      await lockAutomaticStoreSetup(transaction, input.tenantId);
      const replay = await replayAutomaticSetup(transaction, request);
      if (replay !== null) {
        return { setup: replay, targetIds: [] };
      }
      if (await hasRunningAutomaticSetup(transaction, input.tenantId)) {
        throw setupInProgress();
      }
      const publications = await persistAutomaticPublications(transaction, input);
      const setup = await insertAutomaticStoreSetup(transaction, {
        keyId: request.developerApiKeyId,
        idempotencyKey: request.idempotencyKey,
        fingerprint: request.fingerprint,
        plan: input.storedPlan,
        expiresAt: new Date(
          Math.min(request.now.getTime() + SETUP_LIFETIME_MS, request.keyExpiresAt.getTime()),
        ),
        tenantId: input.tenantId,
        storeId: input.storeId,
        approvedBy: input.userId,
        approvedAt: request.now,
        publications,
        profileState: input.storedPlan.profile ? "queued" : null,
        discountState: input.storedPlan.promotion ? "queued" : null,
        skippedProductIds: input.skippedIds,
      });
      await enqueueSkipped(transaction, setup, {
        organizationId: input.tenantId,
        developerApiKeyId: request.developerApiKeyId,
        total: input.total,
      });
      return {
        setup,
        targetIds: [...new Set(publications.flatMap(({ targetIds }) => targetIds))],
      };
    });
  } catch (error) {
    // Two identical requests at once: the second reads the first one's setup.
    const replay = await replayAutomaticSetup(database, request);
    if (replay !== null && !isAppError(error)) {
      return { setup: replay, targetIds: [] };
    }
    throw error;
  }
}
