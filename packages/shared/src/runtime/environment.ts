import { z } from "zod";
import {
  SHOPEE_SHOWCASE_DEFAULT_UNITS,
  SHOPEE_SHOWCASE_MAX_UNITS,
} from "../domain/marketplace-units.ts";
import { configurationError } from "./errors.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

/** LOG_LEVEL accepted in any case (`INFO`, `Info`...) and normalized to lowercase. */
export const logLevelEnvironmentSchema = z
  .string()
  .default("info")
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.enum(LOG_LEVELS));

/**
 * On/off flag, off unless set to "true" or "1". `z.coerce.boolean()` would read "false" as
 * true (any non-empty string), which is the wrong default for a security switch.
 */
export const booleanFlagEnvironmentSchema = z
  .string()
  .default("false")
  .transform((value) => ["true", "1"].includes(value.trim().toLowerCase()));

export const nodeEnvironmentSchema = z
  .enum(["development", "test", "production"])
  .default("development");

/**
 * WEBHOOK_ALLOW_PRIVATE_URLS turns off the guard that keeps customer webhooks away from internal
 * addresses. It exists for local development, and .env.example ships it on, so a copied value
 * must stop production from starting instead of silently opening the internal network.
 */
export function refusePrivateWebhookUrlsInProduction(
  value: { NODE_ENV: string; WEBHOOK_ALLOW_PRIVATE_URLS: boolean },
  context: z.RefinementCtx,
): void {
  if (value.NODE_ENV !== "production") {
    return;
  }

  if (!value.WEBHOOK_ALLOW_PRIVATE_URLS) {
    return;
  }

  context.addIssue({
    code: "custom",
    path: ["WEBHOOK_ALLOW_PRIVATE_URLS"],
    message: "é só para desenvolvimento; em produção deixe desligada (false)",
  });
}

/** AES-256 key for the store tokens at rest: 32 bytes, base64-encoded. */
export const tokenEncryptionKeyEnvironmentSchema = z
  .string()
  .refine((value) => Buffer.from(value, "base64").length === 32, {
    message: "deve ser uma chave de 32 bytes em base64",
  });

/**
 * Chat webhook that receives error logs (item 32.a); unset keeps alerts off. HTTPS only: the
 * alert carries the log line, already redacted, and must not travel in clear text.
 */
export const alertWebhookUrlEnvironmentSchema = z.url({ protocol: /^https$/ }).optional();

/** Above any plan this product would run on: a typo with extra zeros fails startup. */
const EMAIL_DAILY_CAP_MAXIMUM = 100_000;

/** A daily e-mail allowance: a whole number from 0 (send none) up; anything else fails startup. */
function dailyEmailCapSchema(defaultValue: number) {
  return z.coerce.number().int().min(0).max(EMAIL_DAILY_CAP_MAXIMUM).default(defaultValue);
}

/**
 * The most e-mails sent per day (America/Sao_Paulo), by the web app and the worker together.
 * Account e-mails have their own allowance, applied to sign-up e-mails and to access e-mails
 * (new password) each on its own, so neither notices nor sign-ups can hold a password reset back. See docs/decisions/2026-11-20-teto-de-emails.md.
 */
export const emailDailyCapEnvironmentShape = {
  EMAIL_DAILY_CAP: dailyEmailCapSchema(500),
  EMAIL_DAILY_CAP_PER_RECIPIENT: dailyEmailCapSchema(50),
  EMAIL_ACCOUNT_DAILY_CAP: dailyEmailCapSchema(100),
  EMAIL_ACCOUNT_DAILY_CAP_PER_RECIPIENT: dailyEmailCapSchema(10),
};

/**
 * SHOPEE_SHOWCASE_UNITS: units Shopee listings show on top of the real ones (worker and web).
 * A whole number from 0 (off) to 100000; a negative or fractional value fails startup.
 */
export const shopeeShowcaseUnitsEnvironmentSchema = z.coerce
  .number()
  .int()
  .min(0)
  .max(SHOPEE_SHOWCASE_MAX_UNITS)
  .default(SHOPEE_SHOWCASE_DEFAULT_UNITS);

/** What the price floor reads, by the web app and the worker alike: both must refuse one price. */
export const feeEnvironmentShape = {
  /**
   * Mercado Livre commission the previews estimate before an order reports the real one. Its
   * shipping comes from the official table (shared/domain/mercado-livre-shipping.ts).
   */
  ESTIMATED_MARKETPLACE_FEE_BASIS_POINTS: z.coerce.number().int().min(0).max(10_000).default(1400),
  /** Margin a price must keep after every fee; 0 only forbids selling at a loss. */
  MIN_MARGIN_PERCENT: z.coerce.number().int().min(0).max(90).default(0),
};

export interface ParseEnvironmentOptions {
  /** Old variable name → new name. Setting an old name fails startup instead of being ignored. */
  renamedVariables?: Readonly<Record<string, string>>;
}

function renamedVariableIssues(
  source: Record<string, string | undefined>,
  renamedVariables: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(renamedVariables)
    .filter(([oldName]) => source[oldName] !== undefined)
    .map(([oldName, newName]) => `  - ${oldName}: foi renomeada para ${newName}`);
}

/**
 * The variables of `retiredVariables` the source still sets: startup warns that they no longer
 * do anything, instead of ignoring them in silence. A blank value counts as not set.
 */
export function retiredVariablesIn(
  source: Record<string, string | undefined>,
  retiredVariables: readonly string[],
): string[] {
  return retiredVariables.filter((name) => {
    const value = source[name];
    return value !== undefined && value.trim() !== "";
  });
}

/**
 * `NAME=` with nothing after it means "not set", as in any .env file: optional variables left
 * blank (the .env.example ships several) fall back to their default instead of failing a
 * minimum-length rule.
 */
function withoutBlankValues(
  source: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value === undefined || value.trim() !== ""),
  );
}

/**
 * Validates environment variables against a Zod schema at startup.
 * Throws a configuration error listing every invalid, missing or renamed variable.
 */
export function parseEnvironment<TSchema extends z.ZodType>(
  schema: TSchema,
  source: Record<string, string | undefined>,
  options: ParseEnvironmentOptions = {},
): z.infer<TSchema> {
  const present = withoutBlankValues(source);
  const renamedIssues = renamedVariableIssues(present, options.renamedVariables ?? {});
  const parsed = schema.safeParse(present);
  if (parsed.success && renamedIssues.length === 0) {
    return parsed.data;
  }
  const schemaIssues = parsed.success
    ? []
    : parsed.error.issues.map(
        (issue) => `  - ${issue.path.join(".") || "(raiz)"}: ${issue.message}`,
      );
  const details = [...schemaIssues, ...renamedIssues].join("\n");
  throw configurationError(`Variáveis de ambiente inválidas:\n${details}`);
}
