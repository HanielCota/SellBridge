import { createHash, randomBytes } from "node:crypto";
import {
  findLojaProntaLogin,
  linkLojaProntaPurchase,
  lojaProntaBridgeConfig,
  lojaProntaIdentity,
  ownedLojaProntaWorkspace,
  readLojaProntaEligibility,
  requestLojaPronta,
} from "@sellbridge/database/repositories";
import type { BetterAuthPlugin } from "better-auth";
import {
  createAuthEndpoint,
  formCsrfMiddleware,
  getAuthoritativeSessionFromCtx,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { LOJA_PRONTA_CLAIM_PATH } from "./loja-pronta-bridge";

const STATE_LIFETIME_SECONDS = 5 * 60;
const CLAIM_LIFETIME_SECONDS = 60 * 60;
const tokenValue = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const callbackQuery = z.object({ code: z.string().optional(), state: z.string().optional() });

function generateToken() {
  return randomBytes(32).toString("base64url");
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

function pendingKey(token: string) {
  return `loja-pronta-claim:${hash(token)}`;
}

function sellerDestination(slug: string, setup?: string) {
  const path = setup ? `/aprovar-loja/${setup}` : "/dashboard";
  return `${path}?${new URLSearchParams({ perfil: slug })}`;
}

type AuthContext = Parameters<typeof getAuthoritativeSessionFromCtx>[0];
type LinkedAccount = NonNullable<Awaited<ReturnType<typeof findLojaProntaLogin>>>;

function privateResponse(ctx: AuthContext) {
  ctx.setHeader("cache-control", "no-store");
  ctx.setHeader("referrer-policy", "no-referrer");
}

function claimCookie(ctx: AuthContext) {
  return ctx.context.createAuthCookie("loja_pronta_claim", { maxAge: CLAIM_LIFETIME_SECONDS });
}

function stateCookie(ctx: AuthContext) {
  return ctx.context.createAuthCookie("loja_pronta_state", { maxAge: STATE_LIFETIME_SECONDS });
}

async function currentSession(ctx: AuthContext) {
  return getAuthoritativeSessionFromCtx(ctx);
}

function isCustomer(user: object) {
  const role = "role" in user ? user.role : null;
  const banned = "banned" in user && user.banned === true;
  return (role == null || role === "user") && !banned;
}

function canClaimLojaPronta(session: Awaited<ReturnType<typeof currentSession>>, email: string) {
  return Boolean(
    session &&
    !("impersonatedBy" in session.session && session.session.impersonatedBy) &&
    isCustomer(session.user) &&
    session.user.emailVerified &&
    session.user.email.toLowerCase() === email.toLowerCase(),
  );
}

async function openLinkedAccount(
  ctx: AuthContext,
  linked: LinkedAccount,
  session: Awaited<ReturnType<typeof currentSession>>,
  setup?: string,
) {
  if (session) {
    if (
      session.user.id !== linked.userId ||
      ("impersonatedBy" in session.session && session.session.impersonatedBy)
    ) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=outra-conta`);
    }

    throw ctx.redirect(sellerDestination(linked.slug, setup));
  }

  if (linked.twoFactorEnabled || !linked.emailVerified) {
    const destination = sellerDestination(linked.slug, setup);
    throw ctx.redirect(
      setup ? `/login?${new URLSearchParams({ redirect: destination })}` : "/login",
    );
  }

  const adapter = ctx.context.internalAdapter;
  const member = await adapter.findUserById(linked.userId);
  if (!member || !member.emailVerified || !isCustomer(member)) {
    throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
  }

  const created = await adapter.createSession(linked.userId);
  await setSessionCookie(ctx, { session: created, user: member });
  throw ctx.redirect(sellerDestination(linked.slug, setup));
}

async function readPendingClaim(ctx: AuthContext) {
  const token = tokenValue.safeParse(ctx.getCookie(claimCookie(ctx).name));
  if (!token.success) {
    return null;
  }

  const key = pendingKey(token.data);
  const record = await ctx.context.internalAdapter.findVerificationValue(key);
  if (!record || record.expiresAt <= new Date()) {
    return null;
  }

  const parsed = lojaProntaIdentity
    .extend({ setup: z.uuid().optional() })
    .safeParse(JSON.parse(record.value));
  return parsed.success ? { ...parsed.data, key } : null;
}

const setupIdSchema = z.uuid();

const start = createAuthEndpoint(
  "/loja-pronta/start",
  {
    method: "GET",
    query: z.object({ pedido: setupIdSchema.optional() }),
  },
  async (ctx) => {
    privateResponse(ctx);
    const connection = lojaProntaBridgeConfig();
    if (!connection) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
    }

    const state = generateToken();
    const verifier = generateToken();
    const cookie = stateCookie(ctx);
    ctx.setCookie(
      cookie.name,
      [state, verifier, ctx.query.pedido].filter(Boolean).join("."),
      cookie.attributes,
    );
    const authorize = new URL("/api/sellbridge/authorize", connection.origin);
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("challenge", hash(verifier));
    throw ctx.redirect(authorize.href);
  },
);

const callback = createAuthEndpoint(
  "/loja-pronta/callback",
  { method: "GET", query: callbackQuery, requireHeaders: true },
  async (ctx) => {
    privateResponse(ctx);
    const cookie = stateCookie(ctx);
    const [state, verifier, setupParam] = (ctx.getCookie(cookie.name) ?? "").split(".");
    const setup = setupIdSchema.safeParse(setupParam).data;
    ctx.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
    const code = tokenValue.safeParse(ctx.query.code);
    if (
      !tokenValue.safeParse(state).success ||
      !verifier ||
      !tokenValue.safeParse(verifier).success ||
      state !== ctx.query.state ||
      !code.success
    ) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
    }

    let response: unknown;
    try {
      response = await requestLojaPronta({ kind: "exchange", code: code.data, verifier });
    } catch {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
    }

    const parsed = lojaProntaIdentity.safeParse(response);
    if (!parsed.success || Date.parse(parsed.data.expiresAt) <= Date.now()) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
    }

    const identity = parsed.data;
    const [linked, session] = await Promise.all([
      findLojaProntaLogin(database, identity.subject),
      currentSession(ctx),
    ]);
    if (linked) {
      return openLinkedAccount(ctx, linked, session, setup);
    }

    const token = generateToken();
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: pendingKey(token),
      value: JSON.stringify({ ...identity, setup }),
      expiresAt: new Date(Date.now() + CLAIM_LIFETIME_SECONDS * 1_000),
    });
    const pending = claimCookie(ctx);
    ctx.setCookie(pending.name, token, pending.attributes);
    throw ctx.redirect(LOJA_PRONTA_CLAIM_PATH);
  },
);

const claim = createAuthEndpoint(
  "/loja-pronta/claim",
  {
    method: "POST",
    use: [formCsrfMiddleware],
    requireHeaders: true,
    metadata: { allowedMediaTypes: ["application/x-www-form-urlencoded"] },
  },
  async (ctx) => {
    privateResponse(ctx);
    if (ctx.headers.get("origin") !== new URL(environment.APP_URL).origin) {
      return new Response(null, { status: 403 });
    }

    const [pending, session] = await Promise.all([readPendingClaim(ctx), currentSession(ctx)]);
    if (!pending || !session || !canClaimLojaPronta(session, pending.email)) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=outra-conta`);
    }

    const [workspace, expiry] = await Promise.all([
      ownedLojaProntaWorkspace(database, session.user.id),
      readLojaProntaEligibility(pending.subject, true),
    ]);
    if (!expiry || expiry <= new Date()) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=indisponivel`);
    }

    if (
      !workspace ||
      !(await linkLojaProntaPurchase(database, {
        subject: pending.subject,
        userId: session.user.id,
        tenantId: workspace.tenantId,
      }))
    ) {
      throw ctx.redirect(`${LOJA_PRONTA_CLAIM_PATH}?situacao=perfil`);
    }

    await ctx.context.internalAdapter.consumeVerificationValue(pending.key);
    const cookie = claimCookie(ctx);
    ctx.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
    throw ctx.redirect(sellerDestination(workspace.slug, pending.setup));
  },
);

const status = createAuthEndpoint(
  "/loja-pronta/claim-status",
  { method: "GET", requireHeaders: true, metadata: { SERVER_ONLY: true } },
  async (ctx) => {
    const pending = await readPendingClaim(ctx);
    if (!pending) {
      return "unavailable" as const;
    }

    const session = await currentSession(ctx);
    if (!session) {
      return "sign_in" as const;
    }

    return canClaimLojaPronta(session, pending.email)
      ? ("activate" as const)
      : ("wrong_account" as const);
  },
);

export const lojaProntaBridge = {
  id: "loja-pronta-bridge",
  endpoints: {
    lojaProntaStart: start,
    lojaProntaCallback: callback,
    lojaProntaClaim: claim,
    lojaProntaClaimStatus: status,
  },
} satisfies BetterAuthPlugin;
