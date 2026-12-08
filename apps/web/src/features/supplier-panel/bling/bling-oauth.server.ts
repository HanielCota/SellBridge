import { randomBytes } from "node:crypto";
import {
  consumeErpOAuthState,
  createErpOAuthState,
  findSupplierOfProfile,
  getSupplierCompany,
  upsertErpConnection,
} from "@sellbridge/database/repositories";
import { isMarketplaceError } from "@sellbridge/marketplaces";
import {
  blingAuthorizationUrl,
  exchangeBlingCode,
  type BlingTokens,
} from "@sellbridge/marketplaces/bling";
import { blingCompanyProblem } from "@sellbridge/shared/bling-company";
import { logger } from "@sellbridge/shared/logger";
import {
  finishResellerBlingConnect,
  integrationsPage,
} from "@/features/reseller-bling/reseller-bling-oauth.server";
import { appOriginFor } from "@/lib/server/app-origin";
import { database } from "@/lib/server/database";
import { recordImpersonatedCall } from "@/lib/server/impersonation";
import { tokenCipher } from "@/lib/server/marketplaces";
import { listMemberships, type Membership } from "@/lib/server/membership";
import { findLiveSession } from "@/lib/server/tenant-session";
import { blingCredentials, freshBlingAccountCnpj } from "./bling-access.server";
import {
  blingCallbackQuerySchema,
  blingStartQuerySchema,
  erpConnectRefusal,
  type BlingConnectOutcome,
} from "./bling-connection";

const STATE_TTL_IN_MS = 10 * 60 * 1000;
/** 192 random bits for the one-time OAuth state. */
const STATE_BYTES = 24;
const IMPORT_PAGE = "/fornecedor/painel/importar";

interface SupplierProfile {
  readonly supplierId: string;
  readonly slug: string;
}

/** The supplier profiles the user is a member of, with the supplier behind each. */
async function supplierProfilesOf(memberships: readonly Membership[]): Promise<SupplierProfile[]> {
  const supplierMemberships = memberships.filter((membership) => membership.kind === "supplier");
  const found = await Promise.all(
    supplierMemberships.map(async (membership) => {
      const supplier = await findSupplierOfProfile(database, membership.organizationId);
      return supplier === null ? null : { supplierId: supplier.id, slug: membership.slug };
    }),
  );
  return found.filter((profile) => profile !== null);
}

/** Back to the import page with a fixed outcome, on the supplier's own profile when known. */
function importPage(request: Request, outcome: BlingConnectOutcome, profileSlug?: string) {
  const url = new URL(IMPORT_PAGE, appOriginFor(request.url));
  url.searchParams.set("bling", outcome);
  if (profileSlug !== undefined) {
    url.searchParams.set("perfil", profileSlug);
  }
  return Response.redirect(url.toString(), 302);
}

function loginPage(request: Request) {
  const url = new URL("/login", appOriginFor(request.url));
  url.searchParams.set("redirect", IMPORT_PAGE);
  return Response.redirect(url.toString(), 302);
}

async function signedInRequester(request: Request) {
  const session = await findLiveSession(request.headers);
  if (session === null) {
    return null;
  }
  const profiles = await supplierProfilesOf(await listMemberships(session.user.id));
  return {
    userId: session.user.id,
    impersonatedBy: session.session.impersonatedBy ?? null,
    profiles,
  };
}

/**
 * A browser follows these routes, so an unexpected failure (database, session) is logged for
 * Problemas and the supplier lands on the import page with a notice, not a bare error page.
 */
async function landOnImportPageWhenFailing(
  event: string,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    logger.error(`${event}.failed`, { error });
    return importPage(request, "falhou");
  }
}

/**
 * GET /api/integracoes/bling/conectar?fornecedor=<id>: a member of that supplier's profile is
 * sent to Bling's consent page with a one-time state.
 */
export async function handleBlingConnectStart(request: Request): Promise<Response> {
  return landOnImportPageWhenFailing("bling.connect_start", request, async () =>
    startBlingConnect(request),
  );
}

async function startBlingConnect(request: Request): Promise<Response> {
  const requester = await signedInRequester(request);
  if (requester === null) {
    return loginPage(request);
  }
  const credentials = blingCredentials();
  if (credentials === null) {
    return importPage(request, "indisponivel");
  }
  const query = blingStartQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) {
    return importPage(request, "sem_permissao");
  }
  const supplierId = query.data.fornecedor;
  const supplierIds = requester.profiles.map((profile) => profile.supplierId);
  const refusal = erpConnectRefusal({ supplierIds }, supplierId);
  if (refusal !== null) {
    return importPage(request, refusal);
  }
  const state = randomBytes(STATE_BYTES).toString("base64url");
  await createErpOAuthState(database, {
    state,
    supplierId,
    userId: requester.userId,
    provider: "bling",
    ttlMilliseconds: STATE_TTL_IN_MS,
  });
  return Response.redirect(blingAuthorizationUrl({ clientId: credentials.clientId, state }), 302);
}

/**
 * Whether the Bling just authorized belongs to the supplier's company. Until the CNPJ is filled in
 * Marca there is nothing to compare: the check before each note covers that case.
 */
async function isOtherCompanyBling(supplierId: string, tokens: BlingTokens): Promise<boolean> {
  const company = await getSupplierCompany(database, supplierId);
  if (company === null) {
    return false;
  }
  const blingCnpj = await freshBlingAccountCnpj(supplierId, tokens);
  if (blingCompanyProblem(blingCnpj, company.cnpj) === null) {
    return false;
  }
  logger.warn("bling.other_company_refused", { supplierId, side: "supplier" });
  return true;
}

async function saveConnection(input: { supplierId: string; userId: string; code: string }) {
  const credentials = blingCredentials();
  if (credentials === null) {
    return "indisponivel" as const;
  }
  try {
    const tokens = await exchangeBlingCode({ fetchImplementation: fetch, credentials }, input.code);
    if (await isOtherCompanyBling(input.supplierId, tokens)) {
      return "outra_empresa" as const;
    }
    await upsertErpConnection(database, {
      supplierId: input.supplierId,
      provider: "bling",
      userId: input.userId,
      tokens: {
        accessTokenEnc: tokenCipher.encrypt(tokens.accessToken),
        refreshTokenEnc: tokenCipher.encrypt(tokens.refreshToken),
        expiresAt: tokens.expiresAt,
      },
    });
    logger.info("bling.connected", { supplierId: input.supplierId });
    return "conectado" as const;
  } catch (error) {
    if (!isMarketplaceError(error)) {
      throw error;
    }
    logger.warn("bling.connect_failed", { supplierId: input.supplierId, error });
    return "falhou" as const;
  }
}

/**
 * GET /api/integracoes/bling/retorno: the state must be this user's and fresh, and the user must
 * still be a member of that supplier's profile, before the code is traded for tokens. A state
 * a reseller started goes on to the reseller's own connection.
 */
export async function handleBlingConnectCallback(request: Request): Promise<Response> {
  return landOnImportPageWhenFailing("bling.connect_callback", request, async () =>
    finishBlingConnect(request),
  );
}

async function finishBlingConnect(request: Request): Promise<Response> {
  const requester = await signedInRequester(request);
  if (requester === null) {
    return loginPage(request);
  }
  const query = blingCallbackQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) {
    return importPage(request, "resposta_invalida");
  }
  const state = query.data.state;
  const stateRecord =
    state === undefined
      ? null
      : await consumeErpOAuthState(database, {
          state,
          userId: requester.userId,
          provider: "bling",
        });
  if ("error" in query.data) {
    return stateRecord?.kind === "reseller"
      ? integrationsPage(request, "cancelado")
      : importPage(request, "cancelado");
  }
  if (stateRecord === null) {
    return importPage(request, "expirado");
  }
  if (stateRecord.kind === "reseller") {
    return finishResellerBlingConnect(request, {
      tenantId: stateRecord.tenantId,
      userId: requester.userId,
      impersonatedBy: requester.impersonatedBy,
      code: query.data.code,
    });
  }
  const profile = requester.profiles.find((item) => item.supplierId === stateRecord.supplierId);
  const supplierIds = requester.profiles.map((item) => item.supplierId);
  const refusal = erpConnectRefusal({ supplierIds }, stateRecord.supplierId);
  if (refusal !== null || profile === undefined) {
    return importPage(request, refusal ?? "sem_permissao");
  }
  // A visit may connect or reconnect it, under the admin's name; nothing is saved when that
  // trail fails.
  try {
    await recordImpersonatedCall({
      impersonatedBy: requester.impersonatedBy,
      customerId: requester.userId,
      functionName: "supplierBling.connect",
      method: "POST",
    });
  } catch (error) {
    logger.warn("bling.connect_not_recorded", { supplierId: stateRecord.supplierId, error });
    return importPage(request, "falhou", profile.slug);
  }
  const outcome = await saveConnection({
    supplierId: stateRecord.supplierId,
    userId: requester.userId,
    code: query.data.code,
  });
  return importPage(request, outcome, profile.slug);
}
