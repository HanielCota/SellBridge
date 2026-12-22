import { randomUUID } from "node:crypto";
import {
  developerApiKeys,
  listings,
  listingTargets,
  lojaProntaLinks,
  member,
  storeConnections,
  storeSuppliers,
  supplierProducts,
  suppliers,
  user,
} from "@sellbridge/database/schema";
import { createTestTenants, createTestUsers, testStoreInput } from "@sellbridge/database/testing";
import {
  claimStoreSetupProfile,
  createListingWithTargets,
  createStoreSetup,
  finishStoreSetupProfile,
  getStoreSetup,
} from "@sellbridge/database/repositories";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { database } from "@/lib/server/database";
import { listLooseSupplierProducts } from "@sellbridge/database/repositories";
import { planLooseSetupGroups } from "./loose-setup-groups";
import {
  loadStoreSetupApproval,
  persistPublication,
  preparePublications,
  readStoreSetupApproval,
  submitStoreSetupApproval,
} from "./store-setup-approval.server";
import { readStoreSetupStatus } from "./store-setup-status.server";

const mocks = vi.hoisted(() => ({
  emails: [] as string[],
  enqueue: vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
// Suppliers here receive on Mercado Pago: no payment fee goes on top of their costs.
vi.mock("@/features/supplier-payments/asaas.server", () => ({
  asaasContext: () => null,
  ownStockSupplierIds: async () => new Set<string>(),
  receivingAccountsOf: async () => ({ receiving: { provider: "mercado_pago" }, asaas: null }),
}));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    APP_URL: "https://sellbridge.test",
    UPLOADS_DIR: "./uploads-test",
    DEVELOPER_EMAILS: mocks.emails,
    STOCK_SAFETY_UNITS: 0,
    MIN_MARGIN_PERCENT: 0,
    ESTIMATED_MARKETPLACE_FEE_BASIS_POINTS: 1400,
  },
}));
vi.mock("@/lib/server/queues", () => ({ enqueuePublishJobs: mocks.enqueue }));
vi.mock("@/features/billing/billing-config.server", () => ({ billingRules: () => null }));
vi.mock("@/features/listing-ai/listing-ai.server", () => ({
  galleryForChosenAiPhotos: async () => null,
}));
vi.mock("@/features/listings/shopee-questions.server", () => ({
  productShopeeQuestions: async () => [],
}));
vi.mock("@/features/listings/mercado-livre-rates.server", () => ({
  readMercadoLivreRates: async () => null,
}));
vi.mock("@/lib/server/stock-sync", () => ({ requestStockSync: async () => {} }));

afterAll(async () => database.$client.end());

async function fixture() {
  const tenants = await createTestTenants(database, 1);
  const accounts = await createTestUsers(database, 2);
  const [tenantId] = tenants.ids;
  const [userId, developerId] = accounts.ids;
  if (!tenantId || !userId || !developerId) throw new Error("Could not create accounts");
  const subject = randomUUID();
  const now = new Date();
  const [updated] = await database
    .update(user)
    .set({ emailVerified: true })
    .where(eq(user.id, developerId))
    .returning();
  if (!updated) throw new Error("Developer missing");
  mocks.emails.push(updated.email);
  await database.update(user).set({ emailVerified: true }).where(eq(user.id, userId));
  await database
    .insert(member)
    .values({ id: randomUUID(), organizationId: tenantId, userId, role: "owner", createdAt: now });
  await database.insert(lojaProntaLinks).values({ subject, tenantId, userId });
  const [key] = await database
    .insert(developerApiKeys)
    .values({
      name: "Test integration",
      prefix: "key-test",
      secretHash: randomUUID(),
      scopes: ["store-setups:create", "store-setups:read"],
      createdByUserId: developerId,
      expiresAt: new Date(Date.now() + 120_000),
    })
    .returning();
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: "Fornecedor teste", city: "São Paulo", niche: "Moda", state: "SP" })
    .returning();
  const [store] = await database
    .insert(storeConnections)
    .values({
      ...testStoreInput(tenantId, randomUUID()),
      marketplace: "shopee",
    })
    .returning();
  if (!key || !supplier || !store) throw new Error("Could not create setup fixtures");
  onTestFinished(async () => {
    await tenants.cleanup();
    await accounts.cleanup();
    await database.delete(suppliers).where(eq(suppliers.id, supplier.id));
  });
  await database
    .insert(storeSuppliers)
    .values({ storeConnectionId: store.id, supplierId: supplier.id });
  const products = await database
    .insert(supplierProducts)
    .values(
      Array.from({ length: 5 }, (_, index) => ({
        supplierId: supplier.id,
        sku: String(index),
        title: `Produto de teste número ${index + 1}`,
        costCents: 1500,
        suggestedPriceCents: 8900,
        stock: 25,
        description: "Descrição confirmada para o teste.",
      })),
    )
    .returning();
  const plan = {
    subject,
    supplierId: supplier.id,
    profile: { name: "Minha Loja de Teste" },
    products: products.map(({ id, title, description }) => ({
      productId: id,
      title,
      description,
      priceCents: 8900,
    })),
  };
  const input = {
    plan,
    keyId: key.id,
    expiresAt: new Date(Date.now() + 60_000),
    fingerprint: "same-plan",
    idempotencyKey: "fixed-test-key",
  };
  const session = {
    userId,
    tenantId,
    profileKind: "seller" as const,
    role: "user",
    impersonatedBy: null,
  };
  return { input, session, storeId: store.id, tenantId, supplierId: supplier.id };
}

describe("Loja Pronta approval", () => {
  it("only shows the plan to the linked seller while the approval is available", async () => {
    const { input, session } = await fixture();
    const setup = await createStoreSetup(database, input, async () => {});
    const token = setup.approvalToken;
    expect(await loadStoreSetupApproval(session, token)).toMatchObject({
      approved: false,
      plan: input.plan,
    });
    expect(await loadStoreSetupApproval(session, randomUUID())).toBeNull();
    expect(await loadStoreSetupApproval({ ...session, userId: randomUUID() }, token)).toBeNull();
    await database
      .update(developerApiKeys)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(developerApiKeys.id, input.keyId));
    expect(await loadStoreSetupApproval(session, token)).toBeNull();
    await database
      .update(developerApiKeys)
      .set({ expiresAt: new Date(Date.now() + 60_000), revokedAt: new Date() })
      .where(eq(developerApiKeys.id, input.keyId));
    expect(await loadStoreSetupApproval(session, token)).toBeNull();
  });

  it("replays requests, isolates the linked account and creates the five targets once", async () => {
    const { input, session, storeId } = await fixture();
    const [setup, replay] = await Promise.all([
      createStoreSetup(database, input, async () => {}),
      createStoreSetup(database, input, async () => {}),
    ]);
    expect(replay.id).toBe(setup.id);
    expect(replay.approvalToken).toBe(setup.approvalToken);
    await expect(
      createStoreSetup(database, { ...input, fingerprint: "different" }, async () => {}),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(getStoreSetup(database, randomUUID(), setup.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      readStoreSetupApproval({ ...session, userId: randomUUID() }, setup.approvalToken),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      submitStoreSetupApproval(session, setup.approvalToken, randomUUID(), []),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await readStoreSetupStatus(setup, new Date())).status).toBe("awaiting_approval");
    await Promise.all([
      submitStoreSetupApproval(session, setup.approvalToken, storeId, []),
      submitStoreSetupApproval(session, setup.approvalToken, storeId, []),
    ]);
    const saved = await getStoreSetup(database, input.keyId, setup.id);
    expect(await readStoreSetupStatus(saved, new Date())).toMatchObject({
      status: "queued",
      profile: { status: "queued" },
    });
    const targets = await database
      .select()
      .from(listingTargets)
      .where(eq(listingTargets.tenantId, session.tenantId));
    expect(targets).toHaveLength(5);
    const content = await database
      .select({ approved: listings.useApprovedContent })
      .from(listings)
      .where(eq(listings.tenantId, session.tenantId));
    expect(content).toEqual(Array.from({ length: 5 }, () => ({ approved: true })));
  });

  it("claims one profile update once and keeps its result independent of the listings", async () => {
    const { input, session, storeId } = await fixture();
    const setup = await createStoreSetup(database, input, async () => {});
    await submitStoreSetupApproval(session, setup.approvalToken, storeId, []);
    const candidate = { id: setup.id, storeId };
    const now = new Date();
    const claimUntil = new Date(now.getTime() + 60_000);
    const [first, second] = await Promise.all([
      claimStoreSetupProfile(database, candidate, now, claimUntil),
      claimStoreSetupProfile(database, candidate, now, claimUntil),
    ]);
    const winner = first ?? second;
    expect([first, second].filter(Boolean)).toHaveLength(1);
    if (!winner) throw new Error("No worker claimed the profile");
    await finishStoreSetupProfile(
      database,
      winner,
      {
        profileState: "completed",
        profileError: null,
        profileRetryAt: null,
      },
      "Minha Loja de Teste",
    );
    const saved = await getStoreSetup(database, input.keyId, setup.id);
    expect(await readStoreSetupStatus(saved, new Date())).toMatchObject({
      status: "queued",
      profile: { status: "completed" },
    });
  });

  it("rolls back the full approval when the fifth product already has a listing", async () => {
    const { input, session, storeId } = await fixture();
    const product = input.plan.products.at(-1);
    if (!product) throw new Error("Product missing");
    await createListingWithTargets(
      database,
      session.tenantId,
      {
        ...product,
        supplierProductId: product.productId,
      },
      [storeId],
    );
    const setup = await createStoreSetup(database, input, async () => {});
    await expect(
      submitStoreSetupApproval(session, setup.approvalToken, storeId, []),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await getStoreSetup(database, input.keyId, setup.id)).approvedAt).toBeNull();
    const targets = await database
      .select()
      .from(listingTargets)
      .where(eq(listingTargets.tenantId, session.tenantId));
    expect(targets).toHaveLength(1);
  });

  it("publishes a planned loose size with its siblings as one Shopee item", async () => {
    const { tenantId, storeId, supplierId } = await fixture();
    const sizes = await database
      .insert(supplierProducts)
      .values(
        ["36", "37", "38"].map((size) => ({
          supplierId,
          sku: `017-CHI-SLI-AZU-${size}`,
          title: `CHINELO KN SLIN - AZUL ${size}`,
          costCents: 1500,
          suggestedPriceCents: 8900,
          stock: 25,
          description: "Chinelo confortável para o dia a dia.",
        })),
      )
      .returning();
    const [first] = sizes;
    if (!first) throw new Error("Sizes missing");
    const loose = planLooseSetupGroups(
      [first.id],
      await listLooseSupplierProducts(database, supplierId),
      0,
    );
    const plan = {
      subject: randomUUID(),
      supplierId,
      products: [
        {
          productId: first.id,
          title: first.title,
          description: first.description,
          priceCents: 8900,
        },
      ],
    };

    const prepared = await preparePublications(plan, { tenantId, storeId }, new Map(), {
      looseGroups: loose.groups,
    });
    const [publication] = await database.transaction(async (transaction) =>
      Promise.all(prepared.map((item) => persistPublication(transaction, tenantId, storeId, item))),
    );

    expect(publication?.productId).toBe(first.id);
    const created = await database
      .select({ familyId: listings.familyId, title: listings.title })
      .from(listings)
      .where(eq(listings.tenantId, tenantId));
    expect(created).toHaveLength(3);
    expect(new Set(created.map(({ familyId }) => familyId)).size).toBe(1);
    expect(created[0]?.familyId).not.toBeNull();
    expect(created.every(({ title }) => title === "CHINELO KN SLIN")).toBe(true);
    expect(publication?.listingIds).toHaveLength(3);
  });
});
