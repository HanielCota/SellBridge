import { and, desc, eq, inArray, isNull, lte, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isStaffRole } from "@sellbridge/shared/staff-access";
import { z } from "zod";
import type { Database, DatabaseExecutor } from "../client.ts";
import {
  developerApiKeys,
  lojaProntaLinks,
  member,
  organization,
  type PartnerAccountOutcome,
  partnerAccounts,
  partnerIdempotencyKeys,
  partnerPublishAuthorizations,
  type PartnerSupportReason,
  storeConnections,
  tenantProfile,
  termsAcceptances,
  user,
} from "../schema/index.ts";

export const lojaProntaIdentity = z.object({
  subject: z.string().min(1).max(128),
  email: z.email(),
  expiresAt: z.iso.datetime(),
});

export function lojaProntaBridgeConfig() {
  const secret = process.env.SELLBRIDGE_BRIDGE_SECRET;
  const address = process.env.LOJA_PRONTA_BRIDGE_ORIGIN ?? "https://membros.escalashop.com.br";
  const url = URL.canParse(address) ? new URL(address) : null;
  const local = url?.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);

  if (!secret || secret.length < 32 || !url || (!local && url.protocol !== "https:")) {
    return null;
  }

  if (url.origin !== address) {
    return null;
  }

  return { secret, origin: url.origin };
}

export async function requestLojaPronta(
  body:
    { kind: "exchange"; code: string; verifier: string } | { kind: "eligibility"; subject: string },
): Promise<unknown> {
  const config = lojaProntaBridgeConfig();
  if (config === null) {
    return null;
  }

  const response = await fetch(new URL("/api/sellbridge/benefit", config.origin), {
    method: "POST",
    headers: { authorization: `Bearer ${config.secret}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(2_000),
  });
  if (!response.ok) {
    throw new Error(`Loja Pronta benefit endpoint returned ${response.status}`);
  }

  return response.json();
}

export async function ownedLojaProntaWorkspace(database: DatabaseExecutor, userId: string) {
  const [profile] = await database
    .select({ tenantId: organization.id, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      and(eq(member.userId, userId), eq(member.role, "owner"), eq(organization.kind, "seller")),
    )
    .orderBy(member.createdAt, organization.id)
    .limit(1);
  return profile ?? null;
}

const validLink = and(
  eq(member.userId, lojaProntaLinks.userId),
  eq(member.organizationId, lojaProntaLinks.tenantId),
  eq(member.role, "owner"),
  eq(organization.kind, "seller"),
  or(eq(user.role, "user"), isNull(user.role)),
  or(eq(user.banned, false), isNull(user.banned)),
);

export async function findLojaProntaLogin(database: DatabaseExecutor, subject: string) {
  const [link] = await database
    .select({
      userId: lojaProntaLinks.userId,
      tenantId: lojaProntaLinks.tenantId,
      slug: organization.slug,
      twoFactorEnabled: user.twoFactorEnabled,
      emailVerified: user.emailVerified,
      ownerConfirmed:
        sql<boolean>`(${partnerAccounts.subject} is null or ${partnerAccounts.ownerConfirmedAt} is not null)`.mapWith(
          Boolean,
        ),
    })
    .from(lojaProntaLinks)
    .innerJoin(member, eq(member.userId, lojaProntaLinks.userId))
    .innerJoin(organization, eq(organization.id, lojaProntaLinks.tenantId))
    .innerJoin(user, eq(user.id, lojaProntaLinks.userId))
    .leftJoin(partnerAccounts, eq(partnerAccounts.subject, lojaProntaLinks.subject))
    .where(and(eq(lojaProntaLinks.subject, subject), validLink));
  return link ?? null;
}

export async function linkLojaProntaPurchase(
  database: DatabaseExecutor,
  link: { subject: string; userId: string; tenantId: string },
) {
  await database.insert(lojaProntaLinks).values(link).onConflictDoNothing();
  const [saved] = await database
    .select({ subject: lojaProntaLinks.subject })
    .from(lojaProntaLinks)
    .where(
      and(
        eq(lojaProntaLinks.subject, link.subject),
        eq(lojaProntaLinks.userId, link.userId),
        eq(lojaProntaLinks.tenantId, link.tenantId),
      ),
    );
  return saved !== undefined;
}

const eligibilityResponse = z.object({ expiresAt: z.iso.datetime() }).nullable();
const eligibilityCache = new Map<string, { until: number; expires: Promise<Date | null> }>();
const MAX_ELIGIBILITY_CACHE = 2_000;
const ELIGIBILITY_CACHE_MS = 15_000;

async function fetchEligibility(subject: string) {
  try {
    const response = await requestLojaPronta({ kind: "eligibility", subject });
    const parsed = eligibilityResponse.parse(response);
    return parsed === null ? null : new Date(parsed.expiresAt);
  } catch {
    return null;
  }
}

/** Cache completed and concurrent reads briefly. Outages and malformed responses fail closed. */
export async function readLojaProntaEligibility(subject: string, fresh = false) {
  const cached = eligibilityCache.get(subject);
  if (!fresh && cached && cached.until > Date.now()) {
    return cached.expires;
  }

  if (eligibilityCache.size >= MAX_ELIGIBILITY_CACHE) {
    eligibilityCache.clear();
  }

  const expires = fetchEligibility(subject);
  eligibilityCache.set(subject, { until: Date.now() + ELIGIBILITY_CACHE_MS, expires });
  return expires;
}

export async function findLojaProntaBenefit(database: DatabaseExecutor, tenantId: string) {
  if (lojaProntaBridgeConfig() === null) {
    return null;
  }

  const [link] = await database
    .select({ subject: lojaProntaLinks.subject })
    .from(lojaProntaLinks)
    .innerJoin(member, eq(member.userId, lojaProntaLinks.userId))
    .innerJoin(organization, eq(organization.id, lojaProntaLinks.tenantId))
    .innerJoin(user, eq(user.id, lojaProntaLinks.userId))
    .where(and(eq(lojaProntaLinks.tenantId, tenantId), validLink));
  return link ? readLojaProntaEligibility(link.subject) : null;
}

/** What POST /accounts decided for a student; `organizationId` is null only for support. */
export interface PartnerAccount {
  outcome: PartnerAccountOutcome;
  organizationId: string | null;
  supportTicketId: string | null;
  /** False for a linked account until its owner signs in and confirms the link. */
  ownerConfirmed: boolean;
}

/**
 * The decision stored for a subject. A subject linked by the older manual claim (a link with no
 * decision row) reads as linked by e-mail: she claimed it signed in with that e-mail.
 */
export async function findPartnerAccount(
  database: DatabaseExecutor,
  subject: string,
): Promise<PartnerAccount | null> {
  const [decided] = await database
    .select({
      outcome: partnerAccounts.outcome,
      organizationId: partnerAccounts.organizationId,
      supportTicketId: partnerAccounts.supportTicketId,
      ownerConfirmedAt: partnerAccounts.ownerConfirmedAt,
    })
    .from(partnerAccounts)
    .where(eq(partnerAccounts.subject, subject));
  if (decided !== undefined) {
    const { ownerConfirmedAt, ...account } = decided;
    return { ...account, ownerConfirmed: ownerConfirmedAt !== null };
  }
  const [linked] = await database
    .select({ organizationId: lojaProntaLinks.tenantId })
    .from(lojaProntaLinks)
    .where(eq(lojaProntaLinks.subject, subject));
  if (linked === undefined) {
    return null;
  }
  return {
    outcome: "linked_by_email",
    organizationId: linked.organizationId,
    supportTicketId: null,
    ownerConfirmed: true,
  };
}

/** Keeps the first decision for a subject; a concurrent repeat reads the stored one back. */
export async function recordPartnerAccount(
  database: DatabaseExecutor,
  decision: PartnerAccount & {
    subject: string;
    supportReason: PartnerSupportReason | null;
    developerApiKeyId: string;
  },
): Promise<PartnerAccount> {
  const { ownerConfirmed, ...row } = decision;
  await database
    .insert(partnerAccounts)
    .values({ ...row, ownerConfirmedAt: ownerConfirmed ? new Date() : null })
    .onConflictDoNothing();
  const stored = await findPartnerAccount(database, decision.subject);
  if (stored === null) {
    throw new Error("Partner account decision was not stored");
  }
  return stored;
}

/**
 * Marks a pending linked account as confirmed by its owner. Null when the subject has no pending
 * decision (unknown, needs support, or already confirmed), so a repeat changes nothing.
 */
export async function confirmPartnerAccountOwner(
  database: DatabaseExecutor,
  subject: string,
  now: Date,
): Promise<{ organizationId: string | null } | null> {
  const [confirmed] = await database
    .update(partnerAccounts)
    .set({ ownerConfirmedAt: now })
    .where(
      and(
        eq(partnerAccounts.subject, subject),
        isNull(partnerAccounts.ownerConfirmedAt),
        ne(partnerAccounts.outcome, "needs_support"),
      ),
    )
    .returning({ organizationId: partnerAccounts.organizationId });
  return confirmed ?? null;
}

/** Who already uses an e-mail, and in which area of SellBridge. */
export interface EmailAccountUse {
  userId: string;
  isStaff: boolean;
  /** A supplier organization the person belongs to, in any role. */
  supplierOrganizationId: string | null;
  /** The seller organization the person owns (the first one, as the bridge picks it). */
  sellerOrganizationId: string | null;
  /** Any organization the person belongs to, to file a support ticket on. */
  anyOrganizationId: string | null;
}

export async function findEmailAccountUse(
  database: DatabaseExecutor,
  email: string,
): Promise<EmailAccountUse | null> {
  const [found] = await database
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.toLowerCase()))
    .limit(1);
  if (found === undefined) {
    return null;
  }
  const memberships = await database
    .select({ organizationId: member.organizationId, kind: organization.kind })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, found.id))
    .orderBy(member.createdAt, organization.id);
  const supplier = memberships.find((membership) => membership.kind === "supplier");
  const seller = await ownedLojaProntaWorkspace(database, found.id);
  return {
    userId: found.id,
    isStaff: isStaffRole(found.role),
    supplierOrganizationId: supplier?.organizationId ?? null,
    sellerOrganizationId: seller?.tenantId ?? null,
    anyOrganizationId: memberships[0]?.organizationId ?? null,
  };
}

/** A seller organization whose billing holder has a given CPF, with its owner. */
export interface HolderCpfMatch {
  organizationId: string;
  ownerUserId: string;
  ownerEmail: string;
}

const HOLDER_CPF_MATCH_LIMIT = 10;

/** Seller organizations whose billing holder CPF (digits only) equals `cpf`. */
export async function findSellersByHolderCpf(
  database: DatabaseExecutor,
  cpf: string,
): Promise<HolderCpfMatch[]> {
  return database
    .select({
      organizationId: organization.id,
      ownerUserId: user.id,
      ownerEmail: user.email,
    })
    .from(tenantProfile)
    .innerJoin(organization, eq(organization.id, tenantProfile.tenantId))
    .innerJoin(member, eq(member.organizationId, organization.id))
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(eq(tenantProfile.cpf, cpf), eq(organization.kind, "seller"), eq(member.role, "owner")),
    )
    .orderBy(member.createdAt, organization.id)
    .limit(HOLDER_CPF_MATCH_LIMIT);
}

/** The person who owns the linked workspace of a subject. */
/**
 * Who owns the developer key that decided a subject. Null when no partner decision exists (a
 * subject linked by the manual claim has none); `keyOwnerUserId` is null when that key is gone.
 */
export async function findPartnerAccountKeyOwner(
  database: DatabaseExecutor,
  subject: string,
): Promise<{ keyOwnerUserId: string | null } | null> {
  const [row] = await database
    .select({ keyOwnerUserId: developerApiKeys.createdByUserId })
    .from(partnerAccounts)
    .leftJoin(developerApiKeys, eq(developerApiKeys.id, partnerAccounts.developerApiKeyId))
    .where(eq(partnerAccounts.subject, subject));
  if (row === undefined) {
    return null;
  }
  return { keyOwnerUserId: row.keyOwnerUserId };
}

export async function findLinkedOwner(
  database: DatabaseExecutor,
  subject: string,
): Promise<{ userId: string; organizationId: string } | null> {
  const [link] = await database
    .select({ userId: lojaProntaLinks.userId, organizationId: lojaProntaLinks.tenantId })
    .from(lojaProntaLinks)
    .where(eq(lojaProntaLinks.subject, subject));
  return link ?? null;
}

const IDEMPOTENCY_KEY_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Remembers a partner Idempotency-Key with the hash of its request. False when the key was used
 * in the last 7 days for another request; an older use is forgotten and replaced.
 */
export async function claimPartnerIdempotencyKey(
  database: DatabaseExecutor,
  claim: {
    developerApiKeyId: string;
    idempotencyKey: string;
    operation: string;
    fingerprint: string;
    now: Date;
  },
): Promise<boolean> {
  const expiredBefore = new Date(claim.now.getTime() - IDEMPOTENCY_KEY_LIFETIME_MS);
  const sameKey = and(
    eq(partnerIdempotencyKeys.developerApiKeyId, claim.developerApiKeyId),
    eq(partnerIdempotencyKeys.idempotencyKey, claim.idempotencyKey),
  );
  await database
    .delete(partnerIdempotencyKeys)
    .where(and(sameKey, lte(partnerIdempotencyKeys.createdAt, expiredBefore)));
  await database
    .insert(partnerIdempotencyKeys)
    .values({
      developerApiKeyId: claim.developerApiKeyId,
      idempotencyKey: claim.idempotencyKey,
      operation: claim.operation,
      fingerprint: claim.fingerprint,
      createdAt: claim.now,
    })
    .onConflictDoNothing();
  const [stored] = await database
    .select({
      operation: partnerIdempotencyKeys.operation,
      fingerprint: partnerIdempotencyKeys.fingerprint,
    })
    .from(partnerIdempotencyKeys)
    .where(sameKey);
  return stored?.operation === claim.operation && stored.fingerprint === claim.fingerprint;
}

/** The one-time publish authorization as the student gave it on the Loja Pronta screen. */
export interface PublishAuthorizationValues {
  organizationId: string;
  subject: string;
  text: string;
  textVersion: string;
  acceptedAt: Date;
  ip: string;
  userAgent: string;
  developerApiKeyId: string;
}

/**
 * Stores the authorization; the same text version again keeps the first one, a new version
 * replaces it. Returns when the stored one was given.
 */
export async function savePublishAuthorization(
  database: DatabaseExecutor,
  values: PublishAuthorizationValues,
): Promise<Date> {
  const { organizationId, ...replaced } = values;
  await database
    .insert(partnerPublishAuthorizations)
    .values(values)
    .onConflictDoUpdate({
      target: partnerPublishAuthorizations.organizationId,
      set: { ...replaced, createdAt: sql`now()` },
      setWhere: ne(partnerPublishAuthorizations.textVersion, values.textVersion),
    });
  return requirePublishAuthorizedAt(database, organizationId);
}

async function requirePublishAuthorizedAt(
  database: DatabaseExecutor,
  organizationId: string,
): Promise<Date> {
  const stored = await findPublishAuthorizedAt(database, organizationId);
  if (stored === null) {
    throw new Error(`Publish authorization of organization ${organizationId} was not stored`);
  }
  return stored;
}

/** When the organization authorized the partner to publish for it; null when it never did. */
export async function findPublishAuthorizedAt(
  database: DatabaseExecutor,
  organizationId: string,
): Promise<Date | null> {
  const [row] = await database
    .select({ acceptedAt: partnerPublishAuthorizations.acceptedAt })
    .from(partnerPublishAuthorizations)
    .where(eq(partnerPublishAuthorizations.organizationId, organizationId));
  return row?.acceptedAt ?? null;
}

/** The latest terms version the person accepted; null when none. */
export async function findLatestAcceptedTermsVersion(
  database: DatabaseExecutor,
  userId: string,
): Promise<string | null> {
  const [row] = await database
    .select({ version: termsAcceptances.version })
    .from(termsAcceptances)
    .where(eq(termsAcceptances.userId, userId))
    .orderBy(desc(termsAcceptances.acceptedAt), desc(termsAcceptances.version))
    .limit(1);
  return row?.version ?? null;
}

/** The connected Shopee shop of an organization, the oldest when there are more. */
export async function findConnectedShopeeStore(
  database: DatabaseExecutor,
  organizationId: string,
): Promise<{ storeId: string; shopId: string } | null> {
  const [store] = await database
    .select({ storeId: storeConnections.id, shopId: storeConnections.externalShopId })
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, organizationId),
        eq(storeConnections.marketplace, "shopee"),
        eq(storeConnections.status, "connected"),
      ),
    )
    .orderBy(storeConnections.connectedAt, storeConnections.id)
    .limit(1);
  return store ?? null;
}

const otherMember = alias(member, "other_member");

/**
 * Removes a student account the partner flow has just created when a later step failed: the
 * user and the workspaces she owns alone. A workspace with any other member is never removed.
 */
export async function discardNewStudentAccount(database: Database, userId: string): Promise<void> {
  await database.transaction(async (transaction) => {
    const owned = await transaction
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(
        and(
          eq(member.userId, userId),
          eq(member.role, "owner"),
          notExists(
            transaction
              .select({ id: otherMember.id })
              .from(otherMember)
              .where(
                and(
                  eq(otherMember.organizationId, member.organizationId),
                  ne(otherMember.userId, userId),
                ),
              ),
          ),
        ),
      );
    const organizationIds = owned.map((row) => row.organizationId);
    if (organizationIds.length > 0) {
      await transaction.delete(organization).where(inArray(organization.id, organizationIds));
    }
    await transaction.delete(user).where(eq(user.id, userId));
  });
}
