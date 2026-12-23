import { randomInt, randomUUID } from "node:crypto";
import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";
import { eq, inArray } from "drizzle-orm";
import { createDatabase, type Database } from "../client.ts";
import { createListingWithTargets, markTargetPublished } from "../repositories/listings.ts";
import type { ResellerLabelUpload } from "../repositories/shipment-label-files.ts";
import {
  billingAccounts,
  organization,
  supplierProducts,
  suppliers,
  user,
} from "../schema/index.ts";

export function createTestDatabase(): Database {
  loadRootEnvironmentFile();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL é obrigatória para os testes de integração do banco");
  }
  return createDatabase(databaseUrl, { maxConnections: 2 });
}

/** Creates throwaway organizations (tenants) and returns a cleanup function. */
export async function createTestTenants(database: Database, amount: number) {
  const ids = Array.from({ length: amount }, () => randomUUID());
  await database.insert(organization).values(
    ids.map((id) => ({
      id,
      name: `Tenant de teste ${id.slice(0, 6)}`,
      slug: `test-${id}`,
      createdAt: new Date(),
    })),
  );
  async function cleanup(): Promise<void> {
    await database.delete(organization).where(inArray(organization.id, ids));
  }
  return { ids, cleanup };
}

const TEST_PLAN_DAYS = 30;

/** Gives the tenant an active paid plan for the next month, as a confirmed webhook would. */
export async function grantTestPlan(database: Database, tenantId: string, plan: string) {
  const values = {
    plan,
    status: "active",
    periodEnd: new Date(Date.now() + TEST_PLAN_DAYS * 86_400_000),
  };
  await database
    .insert(billingAccounts)
    .values({ tenantId, ...values })
    .onConflictDoUpdate({ target: billingAccounts.tenantId, set: values });
}

/** Creates two tenants (A and B) to check isolation between them. */
export async function createTestTenantPair(database: Database) {
  const tenants = await createTestTenants(database, 2);
  const [tenantA, tenantB] = tenants.ids;
  if (!tenantA || !tenantB) {
    throw new Error("tenants não criados");
  }
  return { tenantA, tenantB, cleanup: tenants.cleanup };
}

/** Creates throwaway users with unique emails and returns a cleanup function. */
export async function createTestUsers(database: Database, amount: number) {
  const ids = Array.from({ length: amount }, () => randomUUID());
  await database.insert(user).values(
    ids.map((id, index) => ({
      id,
      name: `Usuário ${index}`,
      email: `test-${id}@sellbridge.test`,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
  async function cleanup(): Promise<void> {
    await database.delete(user).where(inArray(user.id, ids));
  }
  return { ids, cleanup };
}

interface TestProductInput {
  sku: string;
  title: string;
  costCents: number;
  suggestedPriceCents: number;
  stock?: number;
  imageUrls?: string[];
}

/** Creates a throwaway supplier with one product; cleanup removes both. */
export async function createTestSupplierProduct(database: Database, product: TestProductInput) {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Fornecedor de teste ${product.sku}`, niche: "Teste", state: "ZZ", city: "X" })
    .returning();
  if (!supplier) {
    throw new Error("fornecedor não criado");
  }
  const [created] = await database
    .insert(supplierProducts)
    .values({ supplierId: supplier.id, ...product })
    .returning();
  if (!created) {
    throw new Error("produto não criado");
  }
  const supplierId = supplier.id;
  async function cleanup(): Promise<void> {
    await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  }
  return { supplierId, productId: created.id, cleanup };
}

/** Input for `upsertStoreConnection` with a mock marketplace shop. */
export function testStoreInput(tenantId: string, shopId: string) {
  return {
    tenantId,
    marketplace: "mock" as const,
    externalShopId: shopId,
    shopName: `Loja ${shopId}`,
    accessTokenEnc: "enc-access",
    refreshTokenEnc: "enc-refresh",
    expiresAt: new Date(Date.now() + 3_600_000),
  };
}

/** A reseller with one connected store, as the sync and the bell see it. */
export interface TestSeller {
  tenantId: string;
  storeId: string;
}

/** Publishes the product in each seller's store; returns the target of each tenant. */
export async function publishTestProduct(
  database: Database,
  productId: string,
  sellers: readonly TestSeller[],
): Promise<Map<string, string>> {
  const targets = new Map<string, string>();
  for (const { tenantId, storeId } of sellers) {
    const created = await createListingWithTargets(
      database,
      tenantId,
      {
        supplierProductId: productId,
        title: `Anúncio ${productId}`,
        description: "Descrição",
        priceCents: 3990,
      },
      [storeId],
    );
    const [targetId] = created.targetIds;
    if (!targetId) {
      throw new Error("destino não criado");
    }
    await markTargetPublished(database, targetId, {
      externalId: `EXT-${productId}-${tenantId}`,
      externalUrl: null,
    });
    targets.set(tenantId, targetId);
  }
  return targets;
}

/** A complete delivery address, as the reseller fills it to forward an order. */
export const testAddress = {
  recipient: "Maria Silva",
  street: "Rua das Flores",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "São Paulo",
  state: "SP",
  postalCode: "01001-000",
};

function cpfCheckDigit(digits: readonly number[]): number {
  const weightedSum = digits.reduce(
    (sum, digit, index) => sum + digit * (digits.length + 1 - index),
    0,
  );
  const remainder = (weightedSum * 10) % 11;
  return remainder === 10 ? 0 : remainder;
}

/**
 * A random CPF with valid check digits, so tests never collide on the one-account-per-CPF
 * index (nor with the seeded demo account's CPF).
 */
export function testCpf(): string {
  const base = Array.from({ length: 9 }, () => randomInt(10));
  const first = cpfCheckDigit(base);
  const second = cpfCheckDigit([...base, first]);
  return [...base, first, second].join("");
}

/** A label file as the web app hands it over, "sealed" readably so tests can compare it. */
export function testLabelUpload(content = "%PDF-label"): ResellerLabelUpload {
  return {
    format: content.startsWith("^XA") ? "zpl" : "pdf",
    sizeBytes: content.length,
    seal: (shipmentId) => Buffer.from(`${shipmentId}:${content}`),
  };
}
