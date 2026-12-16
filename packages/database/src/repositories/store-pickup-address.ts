import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  storePickupAddressContent,
  type StorePickupAddressNotice,
} from "@sellbridge/shared/notification-events";
import { z } from "zod";
import type { StorePickupAddressResult } from "@sellbridge/shared/store-pickup-address";
import type { Database, DatabaseExecutor, Transaction } from "../client.ts";
import {
  storeConnections,
  storePickupAddressChecks,
  storeSuppliers,
  suppliers,
} from "../schema/index.ts";
import { clipText, notifyWorkspace } from "./notification-producers.ts";

/** The supplier's address as the NF-e profile keeps it; the lines the reseller types come from it. */
export interface PickupSupplierAddress {
  readonly cep: string;
  readonly street: string;
  readonly number: string;
  readonly complement: string;
  readonly neighborhood: string;
  readonly city: string;
  readonly state: string;
}

// Only the address: a profile that fails other NF-e rules still says where the supplier ships from.
const storedAddressSchema = z.object({
  address: z.object({
    cep: z.string(),
    street: z.string(),
    number: z.string(),
    complement: z.string().nullish(),
    neighborhood: z.string().nullish(),
    city: z.string().nullish(),
    state: z.string().nullish(),
  }),
});

function supplierAddressOf(fiscalProfile: unknown): PickupSupplierAddress | null {
  const parsed = storedAddressSchema.safeParse(fiscalProfile);
  if (!parsed.success) {
    return null;
  }
  const { address } = parsed.data;
  if (address.cep.trim() === "" || address.street.trim() === "") {
    return null;
  }
  return {
    cep: address.cep,
    street: address.street,
    number: address.number,
    complement: address.complement ?? "",
    neighborhood: address.neighborhood ?? "",
    city: address.city ?? "",
    state: address.state ?? "",
  };
}

export interface PickupAddressSupplier {
  readonly id: string;
  readonly name: string;
  /** Null while the supplier has no address on file. */
  readonly address: PickupSupplierAddress | null;
}

export interface PickupAddressLastCheck {
  readonly result: StorePickupAddressResult;
  readonly supplierId: string | null;
  readonly checkedAt: Date;
  readonly appliedAt: Date | null;
}

/** A connected store that SellBridge can read, with the suppliers it sells. */
export interface PickupAddressCheckTarget {
  readonly id: string;
  readonly tenantId: string;
  readonly shopName: string;
  readonly marketplace: string;
  readonly externalShopId: string;
  readonly accessTokenEnc: string;
  readonly suppliers: readonly PickupAddressSupplier[];
  readonly lastCheck: PickupAddressLastCheck | null;
}

async function findPickupAddressSuppliers(
  database: DatabaseExecutor,
  storeConnectionId: string,
): Promise<PickupAddressSupplier[]> {
  const rows = await database
    .select({ id: suppliers.id, name: suppliers.name, fiscalProfile: suppliers.fiscalProfile })
    .from(storeSuppliers)
    .innerJoin(suppliers, eq(suppliers.id, storeSuppliers.supplierId))
    .where(eq(storeSuppliers.storeConnectionId, storeConnectionId));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    address: supplierAddressOf(row.fiscalProfile),
  }));
}

/**
 * The store to check, when it is connected and not a manual one; null otherwise. With a tenant,
 * only a store of that tenant is found.
 */
export async function findPickupAddressCheckTarget(
  database: DatabaseExecutor,
  storeConnectionId: string,
  tenantId: string | null,
): Promise<PickupAddressCheckTarget | null> {
  const conditions = [
    eq(storeConnections.id, storeConnectionId),
    eq(storeConnections.status, "connected"),
    eq(storeConnections.manual, false),
  ];
  const [store] = await database
    .select({
      id: storeConnections.id,
      tenantId: storeConnections.tenantId,
      shopName: storeConnections.shopName,
      marketplace: storeConnections.marketplace,
      externalShopId: storeConnections.externalShopId,
      accessTokenEnc: storeConnections.accessTokenEnc,
      lastResult: storePickupAddressChecks.result,
      lastSupplierId: storePickupAddressChecks.supplierId,
      lastCheckedAt: storePickupAddressChecks.checkedAt,
      lastAppliedAt: storePickupAddressChecks.appliedAt,
    })
    .from(storeConnections)
    .leftJoin(
      storePickupAddressChecks,
      eq(storePickupAddressChecks.storeConnectionId, storeConnections.id),
    )
    .where(
      and(...conditions, ...(tenantId === null ? [] : [eq(storeConnections.tenantId, tenantId)])),
    );
  if (store === undefined || store.accessTokenEnc === null) {
    return null;
  }
  const storeSupplierList = await findPickupAddressSuppliers(database, store.id);
  const lastCheck =
    store.lastResult === null || store.lastCheckedAt === null
      ? null
      : {
          result: store.lastResult,
          supplierId: store.lastSupplierId,
          checkedAt: store.lastCheckedAt,
          appliedAt: store.lastAppliedAt,
        };
  return {
    id: store.id,
    tenantId: store.tenantId,
    shopName: store.shopName,
    marketplace: store.marketplace,
    externalShopId: store.externalShopId,
    accessTokenEnc: store.accessTokenEnc,
    suppliers: storeSupplierList,
    lastCheck,
  };
}

/** Serialize marketplace writes with other checks and changes to the store's suppliers. */
export async function withPickupAddressCheckTarget<Result>(
  database: Database,
  storeConnectionId: string,
  tenantId: string,
  check: (transaction: Transaction, target: PickupAddressCheckTarget) => Promise<Result>,
): Promise<Result | null> {
  return await database.transaction(async (transaction) => {
    const [store] = await transaction
      .select({ id: storeConnections.id })
      .from(storeConnections)
      .where(
        and(
          eq(storeConnections.id, storeConnectionId),
          eq(storeConnections.tenantId, tenantId),
          eq(storeConnections.status, "connected"),
          eq(storeConnections.manual, false),
        ),
      )
      .for("update");
    if (store === undefined) return null;

    // Read the supplier list and the last check after the locked row is ours.
    const target = await findPickupAddressCheckTarget(transaction, store.id, tenantId);
    return target === null ? null : await check(transaction, target);
  });
}

export interface PickupAddressCheckRecord {
  readonly storeConnectionId: string;
  readonly result: StorePickupAddressResult;
  readonly supplierId: string | null;
  readonly now: Date;
  /** Whether SellBridge itself changed the marketplace's pickup and return address now. */
  readonly applied: boolean;
}

function sameSupplier(previous: PickupAddressLastCheck | null, supplierId: string | null): boolean {
  return previous !== null && previous.supplierId === supplierId;
}

/**
 * What to save: a failed read keeps the last verdict for the same supplier (an outage says nothing
 * new), and the time SellBridge changed the address stays while the supplier and verdict hold.
 */
export function nextPickupAddressCheck(
  previous: PickupAddressLastCheck | null,
  record: PickupAddressCheckRecord,
): PickupAddressLastCheck {
  const keepsVerdict =
    record.result === "unavailable" &&
    previous !== null &&
    previous.result !== "unavailable" &&
    sameSupplier(previous, record.supplierId);
  if (keepsVerdict) {
    return { ...previous, checkedAt: record.now };
  }
  if (record.applied) {
    return {
      result: record.result,
      supplierId: record.supplierId,
      checkedAt: record.now,
      appliedAt: record.now,
    };
  }
  const keepsAppliedAt =
    record.result === "ready" &&
    previous?.result === "ready" &&
    sameSupplier(previous, record.supplierId);
  return {
    result: record.result,
    supplierId: record.supplierId,
    checkedAt: record.now,
    appliedAt: keepsAppliedAt ? previous.appliedAt : null,
  };
}

/** Saves the check and returns the verdict the store now shows. */
export async function recordPickupAddressCheck(
  database: DatabaseExecutor,
  record: PickupAddressCheckRecord,
): Promise<StorePickupAddressResult> {
  return database.transaction(async (transaction) => {
    const [previous] = await transaction
      .select({
        result: storePickupAddressChecks.result,
        supplierId: storePickupAddressChecks.supplierId,
        checkedAt: storePickupAddressChecks.checkedAt,
        appliedAt: storePickupAddressChecks.appliedAt,
      })
      .from(storePickupAddressChecks)
      .where(eq(storePickupAddressChecks.storeConnectionId, record.storeConnectionId))
      .for("update");
    const next = nextPickupAddressCheck(previous ?? null, record);
    await transaction
      .insert(storePickupAddressChecks)
      .values({ storeConnectionId: record.storeConnectionId, ...next })
      .onConflictDoUpdate({ target: storePickupAddressChecks.storeConnectionId, set: next });
    return next.result;
  });
}

/** A store that sells no supplier yet has nothing to check: its old verdict goes. */
export async function clearPickupAddressCheck(
  database: DatabaseExecutor,
  storeConnectionId: string,
): Promise<void> {
  await database
    .delete(storePickupAddressChecks)
    .where(eq(storePickupAddressChecks.storeConnectionId, storeConnectionId));
}

/** One store's last check, as the stores page shows it. */
export interface PickupAddressCheckView {
  readonly result: StorePickupAddressResult;
  readonly checkedAt: Date;
  readonly appliedAt: Date | null;
  readonly supplierName: string | null;
  readonly supplierAddress: PickupSupplierAddress | null;
}

export async function listPickupAddressChecks(
  database: Database,
  tenantId: string,
): Promise<Map<string, PickupAddressCheckView>> {
  const rows = await database
    .select({
      storeConnectionId: storePickupAddressChecks.storeConnectionId,
      result: storePickupAddressChecks.result,
      checkedAt: storePickupAddressChecks.checkedAt,
      appliedAt: storePickupAddressChecks.appliedAt,
      supplierName: suppliers.name,
      supplierFiscalProfile: suppliers.fiscalProfile,
    })
    .from(storePickupAddressChecks)
    .innerJoin(
      storeConnections,
      eq(storeConnections.id, storePickupAddressChecks.storeConnectionId),
    )
    .leftJoin(suppliers, eq(suppliers.id, storePickupAddressChecks.supplierId))
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        // Supplier changes commit before their marketplace check finishes.
        sql`exists (
          select 1 from ${storeSuppliers}
          where ${storeSuppliers.storeConnectionId} = ${storeConnections.id}
          having (count(*) = 1 and bool_and(${storeSuppliers.supplierId} = ${storePickupAddressChecks.supplierId}))
            or (count(*) > 1 and ${storePickupAddressChecks.result} = 'several_suppliers')
        )`,
      ),
    );
  return new Map(
    rows.map(({ storeConnectionId, supplierFiscalProfile, ...check }) => [
      storeConnectionId,
      { ...check, supplierAddress: supplierAddressOf(supplierFiscalProfile) },
    ]),
  );
}

/** The supplier's address as the pickup check reads it; null without one on file. */
export async function findSupplierPickupAddress(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<PickupSupplierAddress | null> {
  const [row] = await database
    .select({ fiscalProfile: suppliers.fiscalProfile })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId));
  return row === undefined ? null : supplierAddressOf(row.fiscalProfile);
}

/** Connected stores that sell the supplier, whose pickup address SellBridge reads. */
export async function listPickupAddressStoresOfSupplier(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<{ id: string; tenantId: string }[]> {
  return await database
    .select({ id: storeConnections.id, tenantId: storeConnections.tenantId })
    .from(storeSuppliers)
    .innerJoin(storeConnections, eq(storeConnections.id, storeSuppliers.storeConnectionId))
    .where(
      and(
        eq(storeSuppliers.supplierId, supplierId),
        eq(storeConnections.status, "connected"),
        eq(storeConnections.manual, false),
        inArray(storeConnections.marketplace, ["shopee", "mercado_livre"]),
      ),
    );
}

/** Verdicts that leave the reseller something to do on the marketplace before labels go out. */
const ACTION_NEEDED_RESULTS = [
  "missing",
  "not_marked",
] as const satisfies readonly StorePickupAddressResult[];

export function pickupAddressNeedsAction(result: StorePickupAddressResult | null): boolean {
  return ACTION_NEEDED_RESULTS.some((needed) => needed === result);
}

const NAME_LENGTH = 80;

/**
 * Tells the reseller's workspace that the supplier moved and the store lacks the new address. The
 * bell shows it from the store's verdict; e-mail goes out only where the person turned it on.
 */
export async function notifyPickupAddressNeeded(
  database: DatabaseExecutor,
  notice: { target: PickupAddressCheckTarget; supplierName: string; now: Date },
): Promise<void> {
  const { target } = notice;
  const { marketplace } = target;
  if (marketplace !== "shopee" && marketplace !== "mercado_livre") {
    return;
  }
  await notifyWorkspace(database, {
    tenantId: target.tenantId,
    event: "store_pickup_address",
    dedupeKey: `store:${target.id}:pickup_address:${notice.now.toISOString()}`,
    content: storePickupAddressContent({
      storeName: clipText(target.shopName, NAME_LENGTH),
      supplierName: clipText(notice.supplierName, NAME_LENGTH),
      marketplace,
    }),
  });
}

/** Connected stores of the tenant whose last check left the reseller something to do. */
export async function findPickupAddressStoresForBell(
  database: Database,
  tenantId: string,
  limit: number,
): Promise<
  {
    storeConnectionId: string;
    shopName: string;
    checkedAt: Date;
    marketplace: StorePickupAddressNotice["marketplace"];
  }[]
> {
  const rows = await database
    .select({
      storeConnectionId: storeConnections.id,
      shopName: storeConnections.shopName,
      checkedAt: storePickupAddressChecks.checkedAt,
      marketplace: storeConnections.marketplace,
    })
    .from(storePickupAddressChecks)
    .innerJoin(
      storeConnections,
      eq(storeConnections.id, storePickupAddressChecks.storeConnectionId),
    )
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        eq(storeConnections.status, "connected"),
        inArray(storeConnections.marketplace, ["shopee", "mercado_livre"]),
        inArray(storePickupAddressChecks.result, [...ACTION_NEEDED_RESULTS]),
      ),
    )
    .orderBy(desc(storePickupAddressChecks.checkedAt), asc(storeConnections.id))
    .limit(limit);
  return rows.flatMap(({ marketplace, ...row }) =>
    marketplace === "shopee" || marketplace === "mercado_livre" ? [{ ...row, marketplace }] : [],
  );
}
