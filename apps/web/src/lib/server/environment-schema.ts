import {
  alertWebhookUrlEnvironmentSchema,
  emailDailyCapEnvironmentShape,
  booleanFlagEnvironmentSchema,
  logLevelEnvironmentSchema,
  nodeEnvironmentSchema,
  refusePrivateWebhookUrlsInProduction,
  shopeeShowcaseUnitsEnvironmentSchema,
  tokenEncryptionKeyEnvironmentSchema,
} from "@sellbridge/shared/environment";
import {
  mercadoPagoEnvironmentFields,
  refuseMercadoPagoStandInsInProduction,
} from "@sellbridge/payments/mercado-pago";
import {
  asaasEnvironmentFields,
  billingEnvironmentFields,
  invoiceEnvironmentFields,
  refuseAsaasStandInsInProduction,
} from "@sellbridge/payments/asaas";
import { SUPPORT_ASSISTANT_PROVIDERS } from "@sellbridge/shared/support-assistant";
import { cnpjLookupUrlEnvironmentSchema } from "@sellbridge/shared/cnpj-lookup";
import { z } from "zod";
import {
  CARRIER_TRACKING_PROVIDERS,
  type CarrierTrackingProviderName,
} from "@/features/tracking/carrier-tracking";

/** The value .env.example ships with: fine locally, never in production. */
const PLACEHOLDER_SECRET_PREFIX = "troque-por-";

const serverEnvironmentShape = z.object({
  ...billingEnvironmentFields,
  /**
   * Days a failed renewal (past_due) keeps the plan before the account is left without one: 5 in
   * the reseller contract. Charges due before 2026-12-01 keep at least 7 (subscription-state.ts).
   */
  BILLING_PAST_DUE_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(5),
  NODE_ENV: nodeEnvironmentSchema,
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  APP_URL: z.url(),
  BETTER_AUTH_URL: z.url(),
  /**
   * Extra origins (comma separated) the app is also served on, read by Better Auth too. Our own
   * redirects stay on these hosts instead of jumping to APP_URL, where the session cookie is not.
   */
  BETTER_AUTH_TRUSTED_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    )
    .pipe(z.array(z.url().transform((origin) => new URL(origin).origin))),
  BETTER_AUTH_SECRET: z.string().min(32, "deve ter ao menos 32 caracteres"),
  /**
   * Second lock on the admin "Custos de IA" tab, typed before any cost is sent. Unset, the tab
   * stays locked and says so; the value lives only here because the repository is public.
   */
  ADMIN_AI_COSTS_PASSWORD: z.string().trim().min(1).optional(),
  /**
   * The provisional password Loja Pronta gives its students, set on the accounts its API creates
   * so the same one works here until she picks her own. Unset, those accounts have no password.
   */
  LOJA_PRONTA_STUDENT_DEFAULT_PASSWORD: z.string().trim().min(12).optional(),
  /**
   * The developer account (also in `DEVELOPER_EMAILS`) whose keys may use the Loja Pronta partner
   * scopes. Unset, no key can use them.
   */
  LOJA_PRONTA_PARTNER_EMAIL: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  TOKEN_ENCRYPTION_KEY: tokenEncryptionKeyEnvironmentSchema,
  /**
   * Mercado Livre commission the previews estimate before an order reports the real one. Its
   * shipping comes from the official table (shared/domain/mercado-livre-shipping.ts).
   */
  ESTIMATED_MARKETPLACE_FEE_BASIS_POINTS: z.coerce.number().int().min(0).max(10_000).default(1400),
  /** Margin a price must keep after every fee; 0 only forbids selling at a loss. */
  MIN_MARGIN_PERCENT: z.coerce.number().int().min(0).max(90).default(0),
  /** Units the sync keeps off the marketplaces (the worker's own); none of them may be published. */
  STOCK_SAFETY_UNITS: z.coerce.number().int().min(0).max(1000).default(0),
  /** Units the worker adds to Shopee listings (the worker's own); screens show the real units. */
  SHOPEE_SHOWCASE_UNITS: shopeeShowcaseUnitsEnvironmentSchema,
  UPLOADS_DIR: z.string().min(1).default("./uploads"),
  ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.length > 0),
    ),
  /**
   * Accounts allowed to open the hidden "Chaves de desenvolvedor" page and use developer keys.
   * Comma-separated; empty turns the developer API off for everyone, admins included.
   */
  DEVELOPER_EMAILS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.length > 0),
    ),
  LOG_LEVEL: logLevelEnvironmentSchema,
  ALERT_WEBHOOK_URL: alertWebhookUrlEnvironmentSchema,
  /**
   * Transactional e-mail (password reset, e-mail confirmation). Required in production, where a
   * missing key would make every reset fail; development logs the message instead.
   */
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).default("SellBridge <no-reply@sellbridge.local>"),
  ...emailDailyCapEnvironmentShape,
  /** "Continuar com Google" appears only when both are set. */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  MERCADO_LIVRE_CLIENT_ID: z.string().optional(),
  MERCADO_LIVRE_CLIENT_SECRET: z.string().optional(),
  /**
   * Shopee Open Platform app: the connector stays off until the partner id and key are set.
   * SHOPEE_SANDBOX points it at the Sandbox V2 hosts, whose keys differ from the live ones.
   */
  SHOPEE_PARTNER_ID: z
    .string()
    .regex(/^\d{0,10}$/, "deve ser o número do parceiro")
    .optional(),
  SHOPEE_PARTNER_KEY: z.string().optional(),
  /** Live Push Partner Key from Set Push in the console: Shopee signs live pushes with it. */
  SHOPEE_PUSH_PARTNER_KEY: z.string().optional(),
  SHOPEE_SANDBOX: booleanFlagEnvironmentSchema,
  /**
   * Colour and size grids (decision of 19/11/2026): off until the whole path, from the supplier's
   * form to the grid listing, is ready. Off, suppliers never see the question and nothing changes.
   */
  PRODUCT_GRID_ENABLED: booleanFlagEnvironmentSchema,
  /**
   * Buyer questions answered in SellBridge (decision of 21/11/2026): the "Perguntas" page, its
   * badge and bell entries. Off in production until Guilherme turns it on; the worker has its own.
   */
  BUYER_QUESTIONS_ENABLED: booleanFlagEnvironmentSchema,
  /**
   * Suppliers whose CNPJ already has its own Asaas account connect it with a key of theirs: charges
   * are issued there with SellBridge's fee in the split and no money held (option B, 02/12/2026).
   * Off until the accountant confirms the taxes; off, the option is hidden and no such charge opens.
   */
  ASAAS_OWN_ACCOUNTS_ENABLED: booleanFlagEnvironmentSchema,
  /** TikTok Shop app (Partner Center); the connector stays off until all three are set. */
  TIKTOK_SHOP_APP_KEY: z.string().optional(),
  TIKTOK_SHOP_APP_SECRET: z.string().optional(),
  TIKTOK_SHOP_SERVICE_ID: z.string().optional(),
  /** Bling ERP app (supplier catalog import); the feature stays off until both are set. */
  BLING_CLIENT_ID: z.string().min(1).optional(),
  BLING_CLIENT_SECRET: z.string().min(1).optional(),
  /**
   * SellBridge's Mercado Pago marketplace application: suppliers link their accounts through it
   * and resellers pay them with the split.
   */
  ...mercadoPagoEnvironmentFields,
  ...asaasEnvironmentFields,
  ...invoiceEnvironmentFields,
  /** The public CNPJ query behind the approval of suppliers who sign up alone. */
  CNPJ_LOOKUP_URL: cnpjLookupUrlEnvironmentSchema,
  /**
   * Lets webhook endpoints point to localhost and private networks (local development only).
   * Off in production: otherwise a customer could make the server call internal services.
   */
  WEBHOOK_ALLOW_PRIVATE_URLS: booleanFlagEnvironmentSchema,
  /**
   * Header holding the client IP used by the login rate limit (rule and proxy assumption in
   * lib/server/client-address.ts). Behind the Cloudflare proxy use
   * "cf-connecting-ip": x-forwarded-for would then carry Cloudflare's address for every user.
   */
  CLIENT_IP_HEADER: z.string().trim().toLowerCase().default("x-forwarded-for"),
  /**
   * Refuses new passwords found in known breaches (Have I Been Pwned, item 30.c). "auto" turns it
   * on in production only, so tests and local sign-ups never depend on the outside service.
   */
  LEAKED_PASSWORD_CHECK: z.enum(["auto", "on", "off"]).default("auto"),
  /** Carrier tracking stays off until a real integration is configured. */
  CARRIER_TRACKING_PROVIDER: z.enum(CARRIER_TRACKING_PROVIDERS).optional(),
  /**
   * Who writes the automatic first answer in support. "deepseek" is not wired yet: it reports
   * "not configured" and the local FAQ answers instead.
   */
  SUPPORT_ASSISTANT_PROVIDER: z.enum(SUPPORT_ASSISTANT_PROVIDERS).default("faq"),
  DEEPSEEK_API_KEY: z.string().trim().min(1).optional(),
});

/** SellBridge's Asaas account: the plans' monthly fee is charged there. */
const BILLING_ASAAS_REQUIRED_KEYS = [
  "ASAAS_API_KEY",
  "ASAAS_WALLET_ID",
  "ASAAS_WEBHOOK_TOKEN",
] as const;

/** Without both dates in production, every account would lose its access the day billing starts. */
const TRANSITION_REQUIRED_KEYS = ["BILLING_LAUNCHED_AT", "BILLING_TRANSITION_ENDS_AT"] as const;

type ServerEnvironmentShape = z.infer<typeof serverEnvironmentShape>;

function checkPlaceholderSecret(value: ServerEnvironmentShape, context: z.RefinementCtx) {
  if (!value.BETTER_AUTH_SECRET.startsWith(PLACEHOLDER_SECRET_PREFIX)) {
    return;
  }
  context.addIssue({
    code: "custom",
    path: ["BETTER_AUTH_SECRET"],
    message: "ainda é o valor do .env.example; gere outro com openssl rand -base64 32",
  });
}

function checkProductionBilling(value: ServerEnvironmentShape, context: z.RefinementCtx) {
  if (value.BILLING_UNLIMITED) {
    return;
  }
  for (const key of [...BILLING_ASAAS_REQUIRED_KEYS, ...TRANSITION_REQUIRED_KEYS]) {
    if (value[key] !== undefined) {
      continue;
    }
    context.addIssue({
      code: "custom",
      path: [key],
      message:
        "obrigatória em produção; sem a cobrança dos planos defina BILLING_UNLIMITED=true (sem limites)",
    });
  }
}

function checkBillingTransition(value: ServerEnvironmentShape, context: z.RefinementCtx) {
  const { BILLING_LAUNCHED_AT: launchedAt, BILLING_TRANSITION_ENDS_AT: endsAt } = value;
  if (launchedAt === undefined && endsAt === undefined) {
    return;
  }
  if (launchedAt === undefined || endsAt === undefined) {
    context.addIssue({
      code: "custom",
      path: [launchedAt === undefined ? "BILLING_LAUNCHED_AT" : "BILLING_TRANSITION_ENDS_AT"],
      message: "defina as duas datas da transição (lançamento e fim) ou nenhuma",
    });
    return;
  }
  if (new Date(endsAt) > new Date(launchedAt)) {
    return;
  }
  context.addIssue({
    code: "custom",
    path: ["BILLING_TRANSITION_ENDS_AT"],
    message: "deve ser depois de BILLING_LAUNCHED_AT",
  });
}

/** Without the key password recovery fails for everyone, so production refuses to start. */
function checkProductionEmail(value: ServerEnvironmentShape, context: z.RefinementCtx) {
  if (value.RESEND_API_KEY !== undefined) {
    return;
  }
  context.addIssue({
    code: "custom",
    path: ["RESEND_API_KEY"],
    message: "obrigatória em produção; sem ela a recuperação de senha não envia e-mail",
  });
}

export const serverEnvironmentSchema = serverEnvironmentShape.superRefine((value, context) => {
  checkBillingTransition(value, context);
  if (value.NODE_ENV !== "production") {
    return;
  }
  checkPlaceholderSecret(value, context);
  checkProductionBilling(value, context);
  checkProductionEmail(value, context);
  refuseMercadoPagoStandInsInProduction(value, context);
  refuseAsaasStandInsInProduction(value, context);
  refusePrivateWebhookUrlsInProduction(value, context);
});

/** No synthetic tracking is available in any environment. */
export function carrierTrackingProviderName(
  environment: Pick<ServerEnvironmentShape, "CARRIER_TRACKING_PROVIDER">,
): CarrierTrackingProviderName {
  return environment.CARRIER_TRACKING_PROVIDER ?? "off";
}

export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;
