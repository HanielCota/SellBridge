import {
  billingAccess,
  billingLimits,
  FREE_SALE_LIMIT,
  FREE_SALES_EXHAUSTED_MESSAGE,
  freeSalesEndedByStore,
  STORE_FREE_SALES_USED_MESSAGE,
  type BillingAccessInput,
  type BillingPlanId,
  type BillingRules,
} from "@sellbridge/shared/billing";
import { and, eq, count, isNotNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { forbiddenError } from "@sellbridge/shared/errors";
import type { Database, DatabaseExecutor } from "../client.ts";
import { findLojaProntaBenefit } from "./loja-pronta.ts";
import {
  billingAccounts,
  billingCourtesies,
  billingEvents,
  freeSaleShopUses,
  member,
  organization,
  user,
  listingTargets,
  orders,
  storeConnections,
} from "../schema/index.ts";

export async function getBillingAccount(database: DatabaseExecutor, tenantId: string) {
  const [account] = await database
    .select()
    .from(billingAccounts)
    .where(eq(billingAccounts.tenantId, tenantId));
  return account ?? null;
}

/** The plan the team gave the tenant with no charge, in force or already over; null without one. */
export async function getBillingCourtesy(database: DatabaseExecutor, tenantId: string) {
  const [courtesy] = await database
    .select()
    .from(billingCourtesies)
    .where(eq(billingCourtesies.tenantId, tenantId));
  return courtesy ?? null;
}

/** Gives the tenant a courtesy plan, or replaces the one it has. */
export async function saveBillingCourtesy(
  database: DatabaseExecutor,
  courtesy: {
    tenantId: string;
    plan: BillingPlanId;
    /** The first moment without the plan; null never runs out. */
    expiresAt: Date | null;
    reason: string;
    grantedBy: string;
  },
) {
  const { plan, expiresAt, reason, grantedBy } = courtesy;
  await database
    .insert(billingCourtesies)
    .values(courtesy)
    .onConflictDoUpdate({
      target: billingCourtesies.tenantId,
      set: { plan, expiresAt, reason, grantedBy, grantedAt: new Date() },
    });
}

/** Takes the courtesy plan back. False when the tenant had none. */
export async function deleteBillingCourtesy(
  database: DatabaseExecutor,
  tenantId: string,
): Promise<boolean> {
  const deleted = await database
    .delete(billingCourtesies)
    .where(eq(billingCourtesies.tenantId, tenantId))
    .returning({ tenantId: billingCourtesies.tenantId });
  return deleted.length > 0;
}

export async function requireBillingOwner(database: Database, tenantId: string, userId: string) {
  const [membership] = await database
    .select()
    .from(member)
    .where(and(eq(member.organizationId, tenantId), eq(member.userId, userId)));
  if (!membership || membership.role !== "owner")
    throw forbiddenError("Só o dono da conta pode mudar a assinatura.");
}

/** Serializes capacity and sale-slot checks without blocking foreign key references to the tenant. */
export async function lockBillingTenant(database: DatabaseExecutor, tenantId: string) {
  const [tenant] = await database
    .select({ createdAt: organization.createdAt })
    .from(organization)
    .where(eq(organization.id, tenantId))
    .for("no key update");
  if (tenant === undefined)
    throw forbiddenError(
      "Não achamos a sua conta. Saia e entre de novo; se continuar, fale com o suporte.",
    );
  return tenant.createdAt;
}

/** When the tenant was created: accounts from before the launch get the transition. */
export async function findBillingTenantCreatedAt(database: DatabaseExecutor, tenantId: string) {
  const [tenant] = await database
    .select({ createdAt: organization.createdAt })
    .from(organization)
    .where(eq(organization.id, tenantId));
  if (tenant === undefined)
    throw forbiddenError(
      "Não achamos a sua conta. Saia e entre de novo; se continuar, fale com o suporte.",
    );
  return tenant.createdAt;
}

/** A reversed sale gives its slot back, so the slots in use may have gaps. */
async function freeSaleSlotsInUse(database: DatabaseExecutor, tenantId: string) {
  const rows = await database
    .select({ slot: orders.freeSaleSlot })
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), isNotNull(orders.freeSaleSlot)));
  return new Set(rows.flatMap((row) => (row.slot === null ? [] : [row.slot])));
}

/** The tenant's connected marketplace stores; a manual channel carries the tenant id, never shared. */
function connectedStoresOf(tenantId: string) {
  return and(
    eq(storeConnections.tenantId, tenantId),
    eq(storeConnections.manual, false),
    ne(storeConnections.status, "disconnected"),
  );
}

/** Free sales the tenant's stores took in workspaces that still exist. */
async function freeSalesOfStoresInOtherTenants(database: DatabaseExecutor, tenantId: string) {
  const otherStore = alias(storeConnections, "other_store");
  const [row] = await database
    .select({ used: count() })
    .from(storeConnections)
    .innerJoin(
      otherStore,
      and(
        eq(otherStore.marketplace, storeConnections.marketplace),
        eq(otherStore.externalShopId, storeConnections.externalShopId),
        ne(otherStore.tenantId, tenantId),
      ),
    )
    .innerJoin(orders, eq(orders.storeConnectionId, otherStore.id))
    .where(and(connectedStoresOf(tenantId), isNotNull(orders.freeSaleSlot)));
  return row?.used ?? 0;
}

/** Free sales the tenant's stores took in workspaces deleted since (see `freeSaleShopUses`). */
async function freeSalesOfStoresInDeletedTenants(database: DatabaseExecutor, tenantId: string) {
  const [row] = await database
    .select({ used: sql`coalesce(sum(${freeSaleShopUses.salesUsed}), 0)`.mapWith(Number) })
    .from(storeConnections)
    .innerJoin(
      freeSaleShopUses,
      and(
        eq(freeSaleShopUses.marketplace, storeConnections.marketplace),
        eq(freeSaleShopUses.externalShopId, storeConnections.externalShopId),
      ),
    )
    .where(connectedStoresOf(tenantId));
  return row?.used ?? 0;
}

/** The free offer is once per store: what the tenant's stores already used in other accounts. */
async function freeSalesUsedElsewhere(database: DatabaseExecutor, tenantId: string) {
  const [inOtherTenants, inDeletedTenants] = await Promise.all([
    freeSalesOfStoresInOtherTenants(database, tenantId),
    freeSalesOfStoresInDeletedTenants(database, tenantId),
  ]);
  return Math.min(FREE_SALE_LIMIT, inOtherTenants + inDeletedTenants);
}

async function billingFreeSalesUsed(database: DatabaseExecutor, tenantId: string) {
  const [inUse, elsewhere] = await Promise.all([
    freeSaleSlotsInUse(database, tenantId),
    freeSalesUsedElsewhere(database, tenantId),
  ]);
  return { used: Math.min(FREE_SALE_LIMIT, inUse.size + elsewhere), elsewhere };
}

/**
 * Keeps, per marketplace store, the free sales a workspace about to be deleted took, so the
 * store brings them along to the next workspace that connects it.
 */
export async function keepFreeSalesOfDeletedTenantStores(
  database: DatabaseExecutor,
  tenantId: string,
): Promise<void> {
  const used = await database
    .select({
      marketplace: storeConnections.marketplace,
      externalShopId: storeConnections.externalShopId,
      salesUsed: count(),
    })
    .from(orders)
    .innerJoin(storeConnections, eq(orders.storeConnectionId, storeConnections.id))
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(storeConnections.manual, false),
        isNotNull(orders.freeSaleSlot),
      ),
    )
    .groupBy(storeConnections.marketplace, storeConnections.externalShopId);
  if (used.length === 0) {
    return;
  }
  await database
    .insert(freeSaleShopUses)
    .values(
      used.map((store) => ({ ...store, salesUsed: Math.min(FREE_SALE_LIMIT, store.salesUsed) })),
    )
    .onConflictDoUpdate({
      target: [freeSaleShopUses.marketplace, freeSaleShopUses.externalShopId],
      set: {
        salesUsed: sql`least(${FREE_SALE_LIMIT}, ${freeSaleShopUses.salesUsed} + excluded.sales_used)`,
      },
    });
}

/**
 * The lowest free slot, or null once all are in use. Called before recording the first payment;
 * it takes the billing tenant lock itself, so only sales becoming paid wait on each other.
 */
export async function nextFreeSaleSlot(database: DatabaseExecutor, tenantId: string) {
  await lockBillingTenant(database, tenantId);
  const [inUse, elsewhere] = await Promise.all([
    freeSaleSlotsInUse(database, tenantId),
    freeSalesUsedElsewhere(database, tenantId),
  ]);
  const free = Array.from({ length: FREE_SALE_LIMIT - elsewhere }, (_, index) => index + 1).find(
    (slot) => !inUse.has(slot),
  );
  return free ?? null;
}

export async function findBillingAccessInput(
  database: DatabaseExecutor,
  tenantId: string,
  rules: BillingRules,
  lockedTenantCreatedAt?: Date,
) {
  const [tenantCreatedAt, account, courtesy, freeSales, lojaProntaExpiresAt] = await Promise.all([
    lockedTenantCreatedAt ?? findBillingTenantCreatedAt(database, tenantId),
    getBillingAccount(database, tenantId),
    getBillingCourtesy(database, tenantId),
    billingFreeSalesUsed(database, tenantId),
    findLojaProntaBenefit(database, tenantId),
  ]);
  return {
    subscription: account,
    courtesy,
    tenantCreatedAt,
    transition: rules.transition,
    pastDueGraceDays: rules.pastDueGraceDays,
    freeSalesUsed: freeSales.used,
    freeSalesUsedElsewhere: freeSales.elsewhere,
    lojaProntaExpiresAt,
  };
}

export async function findBillingAccess(
  database: DatabaseExecutor,
  tenantId: string,
  rules: BillingRules,
) {
  return billingAccess(await findBillingAccessInput(database, tenantId, rules));
}

export async function assertBillingSaleAccess(
  database: DatabaseExecutor,
  tenantId: string,
  rules: BillingRules,
  lockedTenantCreatedAt?: Date,
): Promise<void> {
  const input = await findBillingAccessInput(database, tenantId, rules, lockedTenantCreatedAt);
  const access = billingAccess(input);
  if (access.kind === "none") {
    throw forbiddenError(
      freeSalesEndedMessage(input) ??
        "Para continuar com novas vendas, regularize seu plano em Assinatura.",
    );
  }
}

function freeSalesEndedMessage(input: BillingAccessInput): string | null {
  if (input.freeSalesUsed !== FREE_SALE_LIMIT) {
    return null;
  }
  return freeSalesEndedByStore(input)
    ? STORE_FREE_SALES_USED_MESSAGE
    : FREE_SALES_EXHAUSTED_MESSAGE;
}

/**
 * Serializes subscription changes per tenant with a transaction-scoped advisory lock. It holds no
 * row, so publishing and connecting stores never wait on the payment provider (item 16.a, N5).
 * False when another change of the same tenant is still running.
 */
export async function tryLockBillingCheckout(
  database: DatabaseExecutor,
  tenantId: string,
): Promise<boolean> {
  const rows = await database.execute(
    sql`select pg_try_advisory_xact_lock(hashtext('billing-checkout'), hashtext(${tenantId})) as locked`,
  );
  return rows[0]?.locked === true;
}

/**
 * Turning on a subscription's service invoice, one run per subscription: two at once could each
 * schedule the invoice of the same paid charge. False when another run holds it.
 */
export async function tryLockSubscriptionInvoices(
  database: DatabaseExecutor,
  subscriptionId: string,
): Promise<boolean> {
  const rows = await database.execute(
    sql`select pg_try_advisory_xact_lock(hashtext('billing-invoices'), hashtext(${subscriptionId})) as locked`,
  );
  return rows[0]?.locked === true;
}

/** Every account bound to a subscription, for the one-off pass over existing subscriptions. */
export async function listSubscribedBillingAccounts(database: DatabaseExecutor) {
  return database
    .select({
      tenantId: billingAccounts.tenantId,
      subscriptionId: billingAccounts.subscriptionId,
      customerId: billingAccounts.customerId,
      plan: billingAccounts.plan,
    })
    .from(billingAccounts)
    .where(isNotNull(billingAccounts.subscriptionId));
}

/**
 * Stores not disconnected, and live publications: one per destination store, failed ones left
 * out (item 16, N7). A disconnected store keeps its slots: its publications come back alive on
 * reconnect, which only checks the store limit.
 */
export async function billingUsage(database: DatabaseExecutor, tenantId: string) {
  const [listingCounts, storeCounts] = await Promise.all([
    database
      .select({
        value: count(sql`distinct coalesce(${listingTargets.shopeeGroupId}, ${listingTargets.id})`),
      })
      .from(listingTargets)
      .where(and(eq(listingTargets.tenantId, tenantId), ne(listingTargets.status, "error"))),
    database
      .select({ value: count() })
      .from(storeConnections)
      .where(
        and(
          eq(storeConnections.tenantId, tenantId),
          ne(storeConnections.status, "disconnected"),
          eq(storeConnections.manual, false),
        ),
      ),
  ]);
  return { listings: listingCounts[0]?.value ?? 0, stores: storeCounts[0]?.value ?? 0 };
}

/**
 * Refuses when `requested` more stores or listing slots would pass the plan. A listing asks one
 * slot per destination store; a batch asks for all of its slots at once, so it is refused whole
 * instead of stopping halfway at the limit. The free offer uses the entry plan's capacity.
 */
export async function assertBillingCapacity(
  database: DatabaseExecutor,
  input: {
    tenantId: string;
    rules: BillingRules;
    resource: "stores" | "listings";
    requested?: number;
  },
) {
  const { tenantId, resource, requested = 1 } = input;
  // Asking for nothing never passes the plan, even for a tenant already over it after a downgrade.
  if (requested <= 0) {
    return;
  }
  const tenantCreatedAt = await lockBillingTenant(database, tenantId);
  const access = billingAccess(
    await findBillingAccessInput(database, tenantId, input.rules, tenantCreatedAt),
  );
  const limits = billingLimits(access);
  if (limits === null) return;
  const usage = await billingUsage(database, tenantId);
  if (usage[resource] + requested <= limits[resource]) return;
  const what = resource === "stores" ? "conectar lojas" : "publicar anúncios";
  if (access.kind === "free") {
    throw forbiddenError(
      `Limite do plano gratuito atingido. Para ${what}, veja os planos em Assinatura.`,
    );
  }

  if (access.kind !== "plan") {
    throw forbiddenError(`Para ${what}, escolha um plano em Assinatura.`);
  }
  throw forbiddenError(
    `Limite do plano ${access.plan.name} atingido. Para ${what}, mude para um plano maior em Assinatura.`,
  );
}

/** The columns a subscription change writes; the rest of the row stays as it is. */
export type BillingAccountPatch = Partial<
  Pick<
    typeof billingAccounts.$inferInsert,
    | "customerId"
    | "subscriptionId"
    | "plan"
    | "status"
    | "periodEnd"
    | "cancelAtPeriodEnd"
    | "paymentMethod"
    | "scheduledPlan"
    | "scheduledPlanAt"
    | "pendingPlan"
    | "pendingReference"
    | "prepaidUntil"
    | "firstPaidOn"
  >
>;

/** Writes part of the tenant's billing account, creating the row on the first write. */
export async function saveBillingAccount(
  database: DatabaseExecutor,
  tenantId: string,
  patch: BillingAccountPatch,
) {
  await database
    .insert(billingAccounts)
    .values({ tenantId, ...patch })
    .onConflictDoUpdate({ target: billingAccounts.tenantId, set: patch });
}

/**
 * Applies a state read from the provider. A notice delivered twice is applied once, and a read
 * that started before the one already stored never overwrites it.
 */
export async function applyBillingState(
  database: DatabaseExecutor,
  input: {
    tenantId: string;
    /** The provider's notice id; null when the state was read on the reseller's visit. */
    eventId: string | null;
    /** When the state was read from the provider, in Unix milliseconds. */
    observedAt: number;
    patch: BillingAccountPatch;
  },
): Promise<boolean> {
  const [account] = await database
    .select({ lastEventCreated: billingAccounts.lastEventCreated })
    .from(billingAccounts)
    .where(eq(billingAccounts.tenantId, input.tenantId))
    .for("update");
  if (account === undefined || account.lastEventCreated > input.observedAt) return false;
  if (input.eventId !== null) {
    const [event] = await database
      .insert(billingEvents)
      .values({ id: input.eventId })
      .onConflictDoNothing()
      .returning();
    if (event === undefined) return false;
  }
  await database
    .update(billingAccounts)
    .set({ ...input.patch, lastEventCreated: input.observedAt })
    .where(eq(billingAccounts.tenantId, input.tenantId));
  return true;
}

/** The account bound to a subscription, or null for subscriptions outside this application. */
export async function findBillingAccountBySubscription(
  database: DatabaseExecutor,
  subscriptionId: string,
) {
  const [account] = await database
    .select()
    .from(billingAccounts)
    .where(eq(billingAccounts.subscriptionId, subscriptionId));
  return account ?? null;
}

/** The account waiting on a card checkout or an upgrade charge. */
export async function findBillingAccountByPendingReference(
  database: DatabaseExecutor,
  reference: string,
) {
  const [account] = await database
    .select()
    .from(billingAccounts)
    .where(eq(billingAccounts.pendingReference, reference));
  return account ?? null;
}

/**
 * Settles what the account waits on, with `patch` (the plan it paid for, say), only while it
 * still waits on `reference`: what was opened meanwhile is never erased, and a settlement
 * delivered twice applies once. True when this call settled it.
 */
export async function settlePendingReference(
  database: DatabaseExecutor,
  input: { tenantId: string; reference: string; patch?: BillingAccountPatch },
): Promise<boolean> {
  const { tenantId, reference, patch = {} } = input;
  const cleared = await database
    .update(billingAccounts)
    .set({ ...patch, pendingPlan: null, pendingReference: null })
    .where(
      and(eq(billingAccounts.tenantId, tenantId), eq(billingAccounts.pendingReference, reference)),
    )
    .returning({ tenantId: billingAccounts.tenantId });
  return cleared.length > 0;
}

/** The owner's e-mail: the payment provider sends the monthly charges there. */
export async function findBillingOwnerEmail(
  database: DatabaseExecutor,
  tenantId: string,
): Promise<string | null> {
  const [owner] = await database
    .select({ email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, tenantId), eq(member.role, "owner")))
    .limit(1);
  return owner?.email ?? null;
}
