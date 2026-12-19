import {
  approveStoreSetup,
  assertStoresSellSupplier,
  createListingFamilyWithListings,
  createListingWithTargets,
  findAuthorizedSetupStore,
  findLojaProntaLogin,
  findStoreSetupApproval,
  getSellableProductModel,
  listStoreConnections,
  resetStoreSetupProfile,
  resolveDeveloperSupplierChoices,
} from "@sellbridge/database/repositories";
import type { Transaction } from "@sellbridge/database/client";
import type { StoreSetupPlan } from "@sellbridge/shared/developer-api";
import {
  conflictError,
  forbiddenError,
  isAppError,
  notFoundError,
  validationError,
} from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { MIN_GROUPING_PRODUCTS } from "@sellbridge/shared/product-grouping";
import { isStaffRole } from "@sellbridge/shared/staff-access";
import {
  mergeShopeeAttributeAnswers,
  shopeeAttributeAnswersSchema,
  type ShopeeAttributeAnswer,
} from "@sellbridge/shared/shopee-attributes";
import { billingRules } from "@/features/billing/billing-config.server";
import { isDeveloperAccount } from "@/features/developer-api/developer-access";
import { prepareGridListingInput } from "@/features/listings/grid-listing-commands.server";
import { prepareListingForTenant } from "@/features/listings/listing-commands.server";
import {
  assertStoresSellSuppliers,
  enqueueTargets,
} from "@/features/listings/publish-listing.server";
import { productShopeeQuestions } from "@/features/listings/shopee-questions.server";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import type { TenantSession } from "@/lib/server/tenant-session";
import { readStoreSetupStatus } from "./store-setup-status.server";
import type { LooseSetupGroup } from "./loose-setup-groups";
import { suggestSetupAttributes } from "./setup-attribute-suggestions.server";

type Approval = NonNullable<Awaited<ReturnType<typeof findStoreSetupApproval>>>;

async function assertLinkedWorkspace(
  executor: Parameters<typeof findLojaProntaLogin>[0],
  subject: string,
  session: TenantSession,
) {
  const link = await findLojaProntaLogin(executor, subject);
  if (
    link?.userId !== session.userId ||
    link.tenantId !== session.tenantId ||
    !link.emailVerified
  ) {
    throw forbiddenError("Abra este pedido com o perfil de revendedora vinculado à Loja Pronta.");
  }
}

function assertMayApprove(session: TenantSession) {
  if (
    session.profileKind !== "seller" ||
    session.impersonatedBy !== null ||
    isStaffRole(session.role)
  ) {
    throw forbiddenError("A aprovação deve ser feita pela revendedora na conta dela.");
  }
}

function setupFor(approval: Approval | null, session: TenantSession, now: Date) {
  if (!approval) {
    throw notFoundError("Este pedido da Loja Pronta está indisponível.");
  }
  const { setup, key } = approval;
  if (setup.approvedAt !== null) {
    if (setup.tenantId !== session.tenantId || setup.approvedBy !== session.userId) {
      throw notFoundError("Este pedido da Loja Pronta está indisponível.");
    }
    return setup;
  }
  if (
    key.revokedAt !== null ||
    !key.scopes.includes("store-setups:create") ||
    !isDeveloperAccount(
      {
        email: key.email,
        emailVerified: key.emailVerified,
        banned: key.banned === true,
      },
      environment.DEVELOPER_EMAILS,
    )
  ) {
    throw notFoundError("Este pedido da Loja Pronta está indisponível.");
  }
  if (setup.expiresAt <= now || key.expiresAt <= now) {
    throw conflictError(
      "O prazo para aprovar este pedido venceu. Solicite um novo link na Loja Pronta.",
    );
  }
  return setup;
}

async function eligibleStores(tenantId: string, supplierId: string) {
  return (await listStoreConnections(database, tenantId))
    .filter(
      (store) =>
        store.marketplace === "shopee" &&
        store.status === "connected" &&
        store.supplierIds.includes(supplierId),
    )
    .map(({ id, shopName }) => ({ id, shopName }));
}

export async function readStoreSetupApproval(session: TenantSession, token: string) {
  assertMayApprove(session);
  const now = new Date();
  const setup = setupFor(await findStoreSetupApproval(database, token), session, now);
  await assertLinkedWorkspace(database, setup.plan.subject, session);
  const [stores, result] = await Promise.all([
    setup.approvedAt === null ? eligibleStores(session.tenantId, setup.plan.supplierId) : [],
    readStoreSetupStatus(setup, now),
  ]);
  return { plan: setup.plan, stores, result, approved: setup.approvedAt !== null };
}

/** Do not reveal whether an inaccessible approval exists. Unexpected failures remain retryable. */
export async function loadStoreSetupApproval(session: TenantSession, token: string) {
  try {
    return await readStoreSetupApproval(session, token);
  } catch (error) {
    if (
      isAppError(error) &&
      (error.code === "NOT_FOUND" || error.code === "FORBIDDEN" || error.code === "CONFLICT")
    ) {
      return null;
    }
    throw error;
  }
}

async function planForStore(session: TenantSession, token: string, storeId: string) {
  assertMayApprove(session);
  const now = new Date();
  const setup = setupFor(await findStoreSetupApproval(database, token), session, now);
  await assertLinkedWorkspace(database, setup.plan.subject, session);
  if (setup.approvedAt !== null) {
    if (setup.storeId !== storeId) {
      throw conflictError("Este pedido já foi aprovado para outra loja.");
    }
    return {
      setup,
      models: new Map<string, Awaited<ReturnType<typeof getSellableProductModel>>>(),
      descriptions: new Map<string, string>(),
    };
  }

  const stores = await eligibleStores(session.tenantId, setup.plan.supplierId);
  if (!stores.some(({ id }) => id === storeId)) {
    throw validationError("Escolha uma loja Shopee conectada a este fornecedor.");
  }
  const ids = setup.plan.products.map(({ productId }) => productId);
  const choices = await resolveDeveloperSupplierChoices(database, setup.plan.supplierId, ids);
  if (
    choices.length !== ids.length ||
    choices.some(({ requestedId, product }) => requestedId !== product.id)
  ) {
    throw validationError("O catálogo mudou. Volte à Loja Pronta e revise os produtos escolhidos.");
  }
  const models = await Promise.all(
    choices
      .filter(({ product }) => product.hasVariations)
      .map(
        async ({ requestedId }) =>
          [
            requestedId,
            await getSellableProductModel(database, session.tenantId, requestedId),
          ] as const,
      ),
  );
  return {
    setup,
    models: new Map(models),
    descriptions: new Map(
      choices.map(({ product }) => [product.id, product.description.slice(0, 2500)]),
    ),
  };
}

export async function reviewStoreSetupQuestions(
  session: TenantSession,
  token: string,
  storeId: string,
) {
  const { setup, models, descriptions } = await planForStore(session, token, storeId);
  if (setup.approvedAt !== null) {
    return [];
  }
  const reviews = [];
  for (const product of setup.plan.products) {
    const representative = models.get(product.productId)?.combinations[0]?.id ?? product.productId;
    const questions = await productShopeeQuestions(session.tenantId, {
      productId: representative,
      storeConnectionId: storeId,
      title: product.title,
      answers: product.shopeeAttributeAnswers,
    });
    reviews.push({
      productId: product.productId,
      title: product.title,
      questions,
      catalogDescription: descriptions.get(product.productId) ?? "",
    });
  }
  return suggestSetupAttributes(reviews);
}

type PlannedProduct = StoreSetupPlan["products"][number];

interface PrepareContext {
  tenantId: string;
  storeConnectionIds: string[];
  checkStoreSuppliers: typeof assertStoresSellSuppliers;
}

/**
 * One listing family for a planned product and its loose siblings (see `planLooseSetupGroups`).
 * A sibling that cannot go out now (stock gone meanwhile, price under its own cost) stays out;
 * with fewer than two left, the planned product goes out alone.
 */
async function prepareLooseGroup(
  context: PrepareContext,
  product: PlannedProduct,
  group: LooseSetupGroup,
) {
  const listings = [];
  for (const member of group.members) {
    try {
      const { draft } = await prepareListingForTenant(
        context.tenantId,
        {
          ...product,
          productId: member.productId,
          storeConnectionIds: context.storeConnectionIds,
        },
        context.checkStoreSuppliers,
      );
      listings.push({
        supplierProductId: draft.supplierProductId,
        title: group.title,
        description: draft.description,
        priceCents: draft.priceCents,
        shopeeAttributeAnswers: draft.shopeeAttributeAnswers,
        useApprovedContent: true,
        color: member.color,
        size: member.size,
      });
    } catch (error) {
      if (member.productId === product.productId || !isAppError(error)) {
        throw error;
      }
      logger.info("store_setup.loose_sibling_left_out", { productId: member.productId });
    }
  }
  return listings.length < MIN_GROUPING_PRODUCTS
    ? null
    : {
        kind: "grid" as const,
        productId: product.productId,
        input: { modelId: null, familyName: group.title, billing: billingRules(), listings },
      };
}

async function prepareSingle(context: PrepareContext, product: PlannedProduct) {
  const listing = await prepareListingForTenant(
    context.tenantId,
    { ...product, storeConnectionIds: context.storeConnectionIds },
    context.checkStoreSuppliers,
  );
  return {
    kind: "listing" as const,
    productId: product.productId,
    draft: { ...listing.draft, useApprovedContent: true },
  };
}

async function prepareModel(
  context: PrepareContext,
  product: PlannedProduct,
  model: Awaited<ReturnType<typeof getSellableProductModel>>,
) {
  const { input } = await prepareGridListingInput(
    context.tenantId,
    {
      ...product,
      modelId: model.id,
      familyName: product.title,
      supplierProductIds: model.combinations.map(({ id }) => id),
      storeConnectionIds: context.storeConnectionIds,
    },
    context.checkStoreSuppliers,
  );
  return {
    kind: "grid" as const,
    productId: product.productId,
    input: {
      ...input,
      listings: input.listings.map((listing) => ({
        ...listing,
        title: product.title,
        useApprovedContent: true,
      })),
    },
  };
}

export function preparePublications(
  plan: StoreSetupPlan,
  { tenantId, storeId }: { tenantId: string; storeId: string },
  models: ReadonlyMap<string, Awaited<ReturnType<typeof getSellableProductModel>>>,
  {
    checkStoreSuppliers = assertStoresSellSuppliers,
    looseGroups = new Map(),
  }: {
    checkStoreSuppliers?: typeof assertStoresSellSuppliers;
    /** Loose sizes and colours of a planned product to publish with it as one item. */
    looseGroups?: ReadonlyMap<string, LooseSetupGroup>;
  } = {},
) {
  const context = { tenantId, storeConnectionIds: [storeId], checkStoreSuppliers };
  return Promise.all(
    plan.products.map(async (product) => {
      const model = models.get(product.productId);
      if (model) {
        return await prepareModel(context, product, model);
      }
      const group = looseGroups.get(product.productId);
      const grouped = group ? await prepareLooseGroup(context, product, group) : null;
      return grouped ?? (await prepareSingle(context, product));
    }),
  );
}

export type Prepared = Awaited<ReturnType<typeof preparePublications>>;

export async function persistPublication(
  transaction: Transaction,
  tenantId: string,
  storeId: string,
  item: Prepared[number],
) {
  const { productId } = item;
  if (item.kind === "listing") {
    const created = await createListingWithTargets(
      transaction,
      tenantId,
      { ...item.draft, billing: billingRules() },
      [storeId],
    );
    return { productId, listingIds: [created.listingId], targetIds: created.targetIds };
  }
  const created = await createListingFamilyWithListings(transaction, tenantId, item.input, [
    storeId,
  ]);
  if (created.skipped.length > 0) {
    throw conflictError("Já há variações deste produto na loja. Revise a seleção na Loja Pronta.");
  }
  return {
    productId,
    listingIds: created.listed.map(({ listingId }) => listingId),
    targetIds: created.targetIds,
  };
}

async function commitApproval(
  transaction: Transaction,
  session: TenantSession,
  input: {
    token: string;
    storeId: string;
    plan: StoreSetupPlan;
    prepared: Prepared;
  },
) {
  const { token, storeId, plan, prepared } = input;
  const current = setupFor(
    await findStoreSetupApproval(transaction, token, true),
    session,
    new Date(),
  );
  await assertLinkedWorkspace(transaction, current.plan.subject, session);
  if (current.approvedAt !== null) {
    if (current.storeId !== storeId) {
      throw conflictError("Este pedido já foi aprovado para outra loja.");
    }
    return [];
  }
  const identity = { tenantId: session.tenantId, storeId, approvedBy: session.userId };
  if (!(await findAuthorizedSetupStore(transaction, { ...current, ...identity }, true))) {
    throw validationError("A loja Shopee escolhida precisa estar conectada à sua conta.");
  }
  await assertStoresSellSupplier(transaction, session.tenantId, [storeId], plan.supplierId);
  const publications = [];
  for (const item of prepared) {
    publications.push(await persistPublication(transaction, session.tenantId, storeId, item));
  }
  await approveStoreSetup(transaction, current.id, {
    ...identity,
    approvedAt: new Date(),
    publications,
    plan,
    profileState: current.plan.profile ? "queued" : null,
    discountState: current.plan.promotion ? "queued" : null,
  });
  return publications.flatMap((publication) => publication.targetIds);
}

export async function submitStoreSetupApproval(
  session: TenantSession,
  token: string,
  storeId: string,
  answers: { productId: string; answers: ShopeeAttributeAnswer[] }[],
) {
  const { setup, models } = await planForStore(session, token, storeId);
  if (setup.approvedAt !== null) {
    return;
  }
  const checked = new Map(answers.map((entry) => [entry.productId, entry.answers]));
  const plan = {
    ...setup.plan,
    products: setup.plan.products.map((product) => ({
      ...product,
      shopeeAttributeAnswers: shopeeAttributeAnswersSchema.parse(
        mergeShopeeAttributeAnswers(
          product.shopeeAttributeAnswers ?? [],
          checked.get(product.productId) ?? [],
        ),
      ),
    })),
  };
  const prepared = await preparePublications(plan, { tenantId: session.tenantId, storeId }, models);
  const targetIds = await database.transaction((transaction) =>
    commitApproval(transaction, session, { token, storeId, plan, prepared }),
  );
  if (targetIds.length > 0) {
    await enqueueTargets(session.tenantId, targetIds);
  }
}

export async function retryStoreSetupProfile(session: TenantSession, token: string) {
  assertMayApprove(session);
  await database.transaction(async (transaction) => {
    const setup = setupFor(
      await findStoreSetupApproval(transaction, token, true),
      session,
      new Date(),
    );
    await assertLinkedWorkspace(transaction, setup.plan.subject, session);
    if (setup.profileState !== "failed") {
      return;
    }
    if (!(await findAuthorizedSetupStore(transaction, setup, true))) {
      throw conflictError("Reconecte a loja Shopee para tentar atualizar o perfil novamente.");
    }
    await resetStoreSetupProfile(transaction, setup);
  });
}
