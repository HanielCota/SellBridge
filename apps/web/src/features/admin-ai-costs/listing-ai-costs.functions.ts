import { listingAiDraftCostsByReseller } from "@sellbridge/database/repositories";
import { forbiddenError, unauthorizedError } from "@sellbridge/shared/errors";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { auth } from "@/lib/server/auth";
import {
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "@/lib/server/auth-rate-limit";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { staffMiddleware } from "@/lib/server/middleware";
import { sharedRateLimitStore } from "@/lib/server/queues";
import { AI_COSTS_UNLOCK_SECONDS, isUnlockTokenValid } from "./ai-costs-lock";
import { attemptAiCostsUnlock, type AiCostsUnlockAnswer } from "./ai-costs-unlock.server";

const LAST_30_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const UNLOCK_COOKIE = "sb_ai_costs_unlock";
const MAX_PASSWORD_LENGTH = 200;

const unlockInputSchema = z.object({
  password: z.string().max(MAX_PASSWORD_LENGTH, "Senha longa demais."),
});

/** Built on first use: this module is also loaded in the browser, where only the stubs run. */
let tryCounter: ReturnType<typeof createAuthRateLimitStorage> | null = null;

function aiCostsTryCounter(): ReturnType<typeof createAuthRateLimitStorage> {
  if (tryCounter === null) {
    tryCounter = createAuthRateLimitStorage({
      shared: sharedRateLimitStore("admin-ai-costs"),
      fallback: createMemoryRateLimitStore(),
      keySecret: environment.BETTER_AUTH_SECRET,
    });
  }
  return tryCounter;
}

function last30Days(): Date {
  return new Date(Date.now() - LAST_30_DAYS_MS);
}

/** The unlock is tied to the sign-in, so signing out locks the tab again. */
async function currentOwner(userId: string): Promise<{ userId: string; sessionId: string }> {
  const session = await auth.api.getSession({ headers: getRequestHeaders() });
  if (session === null) {
    throw unauthorizedError();
  }
  return { userId, sessionId: session.session.id };
}

async function isUnlocked(userId: string): Promise<boolean> {
  const owner = await currentOwner(userId);
  return isUnlockTokenValid(
    getCookie(UNLOCK_COOKIE),
    owner,
    new Date(),
    environment.BETTER_AUTH_SECRET,
  );
}

/** Whether the tab can be opened at all, and whether this sign-in already typed the password. */
export const getAiCostsAccess = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .handler(async ({ context }) => ({
    configured: environment.ADMIN_AI_COSTS_PASSWORD !== undefined,
    unlocked: await isUnlocked(context.userId),
  }));

export const unlockAiCosts = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("settings.manage")])
  .validator(unlockInputSchema)
  .handler(async ({ context, data }): Promise<AiCostsUnlockAnswer> => {
    const outcome = await attemptAiCostsUnlock({
      typedPassword: data.password,
      configuredPassword: environment.ADMIN_AI_COSTS_PASSWORD,
      owner: await currentOwner(context.userId),
      now: new Date(),
      secret: environment.BETTER_AUTH_SECRET,
      consumeTry: (key, rule) => aiCostsTryCounter().consume(key, rule),
    });
    if (outcome.status !== "unlocked") {
      return outcome;
    }
    setCookie(UNLOCK_COOKIE, outcome.token, {
      httpOnly: true,
      secure: environment.APP_URL.startsWith("https:"),
      sameSite: "strict",
      path: "/",
      maxAge: AI_COSTS_UNLOCK_SECONDS,
    });
    return { status: "unlocked" };
  });

/** The per-reseller costs of the last 30 days; refused until the password was typed. */
export const getListingAiCosts = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .handler(async ({ context }) => {
    if (!(await isUnlocked(context.userId))) {
      throw forbiddenError("Digite a senha da aba Custos de IA para ver os valores.");
    }
    return listingAiDraftCostsByReseller(database, last30Days());
  });
