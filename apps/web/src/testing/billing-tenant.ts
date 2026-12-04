import type { Database } from "@sellbridge/database/client";
import { getBillingAccount } from "@sellbridge/database/repositories/billing";
import { saveBillingHolder } from "@sellbridge/database/repositories/region";
import { billingEvents, member } from "@sellbridge/database/schema";
import { createTestTenants, createTestUsers, testCpf } from "@sellbridge/database/testing";
import type { BillingAddress } from "@sellbridge/shared/billing-address";
import { eq } from "drizzle-orm";

export const TEST_BILLING_ADDRESS: BillingAddress = {
  cep: "01310100",
  street: "Avenida Paulista",
  number: "1000",
  complement: "",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
};

/** A reseller's account: its owner, a member who is not the owner, and who invoices go to. */
export interface BillingTenant {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly memberId: string;
  /** The holder's CPF, or null when the account has no billing details yet. */
  readonly cpf: string | null;
  cleanup(): Promise<void>;
}

/**
 * Creates a throwaway tenant with an owner and a plain member; with `holder`, also the billing
 * details (name, a unique CPF and the address, no phone). Cleanup removes all of it.
 */
export async function createBillingTenant(
  database: Database,
  options: { holder: boolean } = { holder: true },
): Promise<BillingTenant> {
  const tenants = await createTestTenants(database, 1);
  const users = await createTestUsers(database, 2);
  const [tenantId] = tenants.ids;
  const [ownerId, memberId] = users.ids;
  if (tenantId === undefined || ownerId === undefined || memberId === undefined) {
    throw new Error("billing tenant not created");
  }
  await database.insert(member).values([
    {
      id: `owner-${ownerId}`,
      organizationId: tenantId,
      userId: ownerId,
      role: "owner",
      createdAt: new Date(),
    },
    {
      id: `member-${memberId}`,
      organizationId: tenantId,
      userId: memberId,
      role: "member",
      createdAt: new Date(),
    },
  ]);
  const cpf = options.holder ? testCpf() : null;
  if (cpf !== null) {
    await saveBillingHolder(database, tenantId, {
      fullName: "Loja Teste",
      cpf,
      address: TEST_BILLING_ADDRESS,
    });
  }
  async function cleanup(): Promise<void> {
    await tenants.cleanup();
    await users.cleanup();
  }
  return {
    tenantId,
    ownerId,
    ownerEmail: `test-${ownerId}@sellbridge.test`,
    memberId,
    cpf,
    cleanup,
  };
}

/** The tenant's billing account as stored; fails the test when there is none. */
export async function storedBillingAccount(database: Database, tenantId: string) {
  const account = await getBillingAccount(database, tenantId);
  if (account === null) throw new Error(`no billing account stored for tenant ${tenantId}`);
  return account;
}

/** Whether a provider notice was recorded as processed. */
export async function isBillingEventStored(database: Database, eventId: string): Promise<boolean> {
  const rows = await database
    .select({ id: billingEvents.id })
    .from(billingEvents)
    .where(eq(billingEvents.id, eventId));
  return rows.length > 0;
}
