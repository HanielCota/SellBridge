import {
  DEFAULT_NEW_SUPPLIER_DELIVERIES,
  type PaymentAccountReviewStatus,
  type PaymentProviderName,
} from "@sellbridge/shared/payment-accounts";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  orderShipments,
  platformSettings,
  shipmentPayments,
  supplierApprovals,
  supplierPaymentAccounts,
  supplierPaymentChoices,
  suppliers,
} from "../schema/index.ts";
import type { SupplierPaymentAccount } from "./supplier-payments.ts";

/**
 * Saves the supplier's new Asaas account: its key encrypted, its wallet for the split, and its
 * documents waiting for Asaas's review. Opening it again replaces the old key.
 */
export async function saveAsaasAccount(
  database: Database,
  input: {
    supplierId: string;
    userId: string | null;
    providerAccountId: string;
    walletId: string;
    apiKeyEnc: string;
  },
): Promise<SupplierPaymentAccount> {
  const values = {
    accessTokenEnc: input.apiKeyEnc,
    refreshTokenEnc: null,
    expiresAt: null,
    providerAccountId: input.providerAccountId,
    walletId: input.walletId,
    ownAccount: false,
    reviewStatus: "pending" as const,
    status: "connected" as const,
    lastError: null,
    connectedByUserId: input.userId,
    connectedAt: new Date(),
  };
  const [row] = await database
    .insert(supplierPaymentAccounts)
    .values({ supplierId: input.supplierId, provider: "asaas", ...values })
    .onConflictDoUpdate({
      target: [supplierPaymentAccounts.supplierId, supplierPaymentAccounts.provider],
      set: values,
    })
    .returning();
  if (row === undefined) {
    throw new Error(`Asaas account not saved for supplier ${input.supplierId}`);
  }
  return row;
}

/**
 * Connects the supplier's own Asaas account (one its CNPJ already had) with the key it gave,
 * already checked with Asaas: its charges are issued there, with SellBridge's fee in the split.
 * Connecting again replaces the key and clears an earlier error.
 */
export async function saveOwnAsaasAccount(
  database: Database,
  input: { supplierId: string; userId: string | null; accessTokenEnc: string; walletId: string },
): Promise<SupplierPaymentAccount> {
  const values = {
    accessTokenEnc: input.accessTokenEnc,
    refreshTokenEnc: null,
    expiresAt: null,
    providerAccountId: null,
    walletId: input.walletId,
    ownAccount: true,
    reviewStatus: "approved" as const,
    status: "connected" as const,
    lastError: null,
    connectedByUserId: input.userId,
    connectedAt: new Date(),
  };
  const [row] = await database
    .insert(supplierPaymentAccounts)
    .values({ supplierId: input.supplierId, provider: "asaas", ...values })
    .onConflictDoUpdate({
      target: [supplierPaymentAccounts.supplierId, supplierPaymentAccounts.provider],
      set: values,
    })
    .returning();
  if (row === undefined) {
    throw new Error(`Own Asaas account not saved for supplier ${input.supplierId}`);
  }
  return row;
}

/**
 * The CNPJs SellBridge has for the supplier (its invoice data and the automatic sign-up check),
 * digits only and without repeats; empty when it has none.
 */
export async function findSupplierKnownDocuments(
  database: Database,
  supplierId: string,
): Promise<string[]> {
  const [row] = await database
    .select({ fiscalProfile: suppliers.fiscalProfile, approvalCnpj: supplierApprovals.cnpj })
    .from(suppliers)
    .leftJoin(supplierApprovals, eq(supplierApprovals.supplierId, suppliers.id))
    .where(eq(suppliers.id, supplierId));
  if (row === undefined) {
    return [];
  }
  const documents = [row.fiscalProfile?.cnpj, row.approvalCnpj]
    .map((value) => (value ?? "").replaceAll(/\D/g, ""))
    .filter((digits) => digits !== "");
  return [...new Set(documents)];
}

/**
 * Records where Asaas's review of the account's documents stands. An approval also dates the
 * account from now: until then, no one could pay the supplier.
 */
export async function setPaymentAccountReview(
  database: Database,
  input: { accountId: string; reviewStatus: PaymentAccountReviewStatus },
): Promise<void> {
  const { reviewStatus, connectedAt } = supplierPaymentAccounts;
  const approvedNow = sql`case when ${reviewStatus} is distinct from 'approved' then now() else ${connectedAt} end`;
  await database
    .update(supplierPaymentAccounts)
    .set({
      reviewStatus: input.reviewStatus,
      ...(input.reviewStatus === "approved" ? { connectedAt: approvedNow } : {}),
    })
    .where(eq(supplierPaymentAccounts.id, input.accountId));
}

export async function findSupplierPaymentChoice(
  database: Database,
  supplierId: string,
): Promise<PaymentProviderName | null> {
  const [row] = await database
    .select({ provider: supplierPaymentChoices.provider })
    .from(supplierPaymentChoices)
    .where(eq(supplierPaymentChoices.supplierId, supplierId));
  return row?.provider ?? null;
}

/** The supplier's choice for new payments; payments already open or paid keep their provider. */
export async function saveSupplierPaymentChoice(
  database: Database,
  input: { supplierId: string; provider: PaymentProviderName; userId: string },
): Promise<void> {
  const values = { provider: input.provider, chosenByUserId: input.userId, chosenAt: new Date() };
  await database
    .insert(supplierPaymentChoices)
    .values({ supplierId: input.supplierId, ...values })
    .onConflictDoUpdate({ target: supplierPaymentChoices.supplierId, set: values });
}

/** The supplier's parcels delivered (only the marketplace or the reseller confirms a delivery). */
export async function countConfirmedDeliveries(
  database: Database,
  supplierId: string,
): Promise<number> {
  const [row] = await database
    .select({ total: count() })
    .from(orderShipments)
    .where(and(eq(orderShipments.supplierId, supplierId), eq(orderShipments.status, "delivered")));
  return row?.total ?? 0;
}

export interface NewSupplierRuleSetting {
  enabled: boolean;
  deliveries: number;
}

const DEFAULT_NEW_SUPPLIER_RULE: NewSupplierRuleSetting = {
  enabled: false,
  deliveries: DEFAULT_NEW_SUPPLIER_DELIVERIES,
};

export async function getNewSupplierRule(database: Database): Promise<NewSupplierRuleSetting> {
  const [row] = await database
    .select({
      enabled: platformSettings.newSupplierProtection,
      deliveries: platformSettings.newSupplierDeliveries,
    })
    .from(platformSettings)
    .where(eq(platformSettings.id, 1));
  return row ?? DEFAULT_NEW_SUPPLIER_RULE;
}

/** Saves the rule; the database refuses a number of deliveries outside 1–1000. */
export async function setNewSupplierRule(
  database: Database,
  input: NewSupplierRuleSetting & { userId: string },
): Promise<NewSupplierRuleSetting> {
  const values = {
    newSupplierProtection: input.enabled,
    newSupplierDeliveries: input.deliveries,
    updatedByUserId: input.userId,
    updatedAt: new Date(),
  };
  const [row] = await database
    .insert(platformSettings)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: platformSettings.id, set: values })
    .returning();
  if (row === undefined) {
    throw new Error("Platform settings not saved");
  }
  return { enabled: row.newSupplierProtection, deliveries: row.newSupplierDeliveries };
}

/** The guarantee holding a paid parcel's money, as last read from Asaas. */
export async function saveShipmentPaymentEscrow(
  database: Database,
  input: {
    paymentId: string;
    escrowId: string;
    escrowStatus: "active" | "done";
    escrowExpiresAt: Date;
  },
): Promise<void> {
  await database
    .update(shipmentPayments)
    .set({
      escrowId: input.escrowId,
      escrowStatus: input.escrowStatus,
      escrowExpiresAt: input.escrowExpiresAt,
    })
    .where(eq(shipmentPayments.id, input.paymentId));
}

/**
 * Records the fee the provider kept from a paid parcel, once: a later reading never replaces it.
 *
 * @param feeCents - The provider's fee in cents, a non-negative integer.
 */
export async function saveShipmentPaymentProviderFee(
  database: Database,
  input: { paymentId: string; feeCents: number },
): Promise<void> {
  await database
    .update(shipmentPayments)
    .set({ providerFeeCents: input.feeCents })
    .where(
      and(eq(shipmentPayments.id, input.paymentId), isNull(shipmentPayments.providerFeeCents)),
    );
}

/** Puts back in service an account whose protection was missing and is now on. */
export async function markAsaasAccountProtected(
  database: Database,
  accountId: string,
): Promise<void> {
  await database
    .update(supplierPaymentAccounts)
    .set({ status: "connected", lastError: null })
    .where(
      and(
        eq(supplierPaymentAccounts.id, accountId),
        eq(supplierPaymentAccounts.lastError, "protection_missing"),
      ),
    );
}
