import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { DatabaseExecutor } from "../client.ts";
import { lojaProntaLinks, member, organization, user } from "../schema/index.ts";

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
    })
    .from(lojaProntaLinks)
    .innerJoin(member, eq(member.userId, lojaProntaLinks.userId))
    .innerJoin(organization, eq(organization.id, lojaProntaLinks.tenantId))
    .innerJoin(user, eq(user.id, lojaProntaLinks.userId))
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
