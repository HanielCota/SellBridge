import {
  alertWebhookUrlEnvironmentSchema,
  emailDailyCapEnvironmentShape,
  feeEnvironmentShape,
  booleanFlagEnvironmentSchema,
  logLevelEnvironmentSchema,
  nodeEnvironmentSchema,
  parseEnvironment,
  refusePrivateWebhookUrlsInProduction,
  shopeeShowcaseUnitsEnvironmentSchema,
  tokenEncryptionKeyEnvironmentSchema,
} from "@sellbridge/shared/environment";
import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";
import {
  mercadoPagoEnvironmentFields,
  refuseMercadoPagoStandInsInProduction,
} from "@sellbridge/payments/mercado-pago";
import {
  asaasEnvironmentFields,
  refuseAsaasStandInsInProduction,
} from "@sellbridge/payments/asaas";
import { cnpjLookupUrlEnvironmentSchema } from "@sellbridge/shared/cnpj-lookup";
import { z } from "zod";

loadRootEnvironmentFile();

const workerEnvironmentSchema = z
  .object({
    NODE_ENV: nodeEnvironmentSchema,
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    APP_URL: z.url(),
    TOKEN_ENCRYPTION_KEY: tokenEncryptionKeyEnvironmentSchema,
    LOG_LEVEL: logLevelEnvironmentSchema,
    ALERT_WEBHOOK_URL: alertWebhookUrlEnvironmentSchema,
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
    SHOPEE_SANDBOX: booleanFlagEnvironmentSchema,
    /** TikTok Shop app (Partner Center); the connector stays off until all three are set. */
    TIKTOK_SHOP_APP_KEY: z.string().optional(),
    TIKTOK_SHOP_APP_SECRET: z.string().optional(),
    TIKTOK_SHOP_SERVICE_ID: z.string().optional(),
    /** Bling ERP app: token refresh and catalog sending stay off until both are set. */
    BLING_CLIENT_ID: z.string().min(1).optional(),
    BLING_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * SellBridge's Mercado Pago marketplace application, the same keys as the web app: the
     * worker reads supplier payments back and refunds them. Off until all three are set.
     */
    ...mercadoPagoEnvironmentFields,
    ...asaasEnvironmentFields,
    /** Must match the web app's: it decides which account a supplier receives in, so its price. */
    ASAAS_OWN_ACCOUNTS_ENABLED: booleanFlagEnvironmentSchema,
    ...feeEnvironmentShape,
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    LISTING_AI_DEEPSEEK_API_KEY: z.string().trim().min(1).optional(),
    LISTING_AI_OPENAI_API_KEY: z.string().trim().min(1).optional(),
    /**
     * Sellable units kept off the marketplaces, per product, as a buffer against shelf counts
     * that lag behind reality. 0 (the default) offers everything that is sellable.
     */
    STOCK_SAFETY_UNITS: z.coerce.number().int().min(0).max(1000).default(0),
    /** Units Shopee listings show on top of the real ones while there are real units to sell. */
    SHOPEE_SHOWCASE_UNITS: shopeeShowcaseUnitsEnvironmentSchema,
    /** When set, exposes GET /health on this port (container probes, E2E readiness). */
    /** The public CNPJ query behind the approval of suppliers who sign up alone. */
    CNPJ_LOOKUP_URL: cnpjLookupUrlEnvironmentSchema,
    WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    /** The commit this deploy was built from (the Dockerfile bakes in Coolify's build argument). */
    SOURCE_COMMIT: z.string().trim().max(100).optional(),
    /**
     * Lets webhook endpoints point to localhost and private networks (local development only).
     * Off in production: otherwise a customer could make the server call internal services.
     */
    WEBHOOK_ALLOW_PRIVATE_URLS: booleanFlagEnvironmentSchema,
    /**
     * Forwards a paid order to its suppliers on its own and e-mails each one its link (item 21.b).
     * Off by default until the supplier login decision (D6); see docs/decisions.md.
     */
    AUTO_FORWARD_ENABLED: booleanFlagEnvironmentSchema,
    /**
     * Reads Mercado Livre buyer questions (notifications and a 30-minute check) so resellers answer
     * them in SellBridge. Off until Guilherme turns it on; see docs/decisions/2026-11-21-perguntas-do-comprador.md.
     */
    BUYER_QUESTIONS_ENABLED: booleanFlagEnvironmentSchema,
    /** Resend key for the supplier e-mails; without it development logs them and production refuses. */
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).default("SellBridge <no-reply@sellbridge.local>"),
    ...emailDailyCapEnvironmentShape,
  })
  .superRefine((value, context) => {
    refusePrivateWebhookUrlsInProduction(value, context);

    if (
      value.LISTING_AI_DEEPSEEK_API_KEY !== undefined &&
      value.LISTING_AI_OPENAI_API_KEY !== undefined &&
      !value.APP_URL.startsWith("https://")
    ) {
      context.addIssue({
        code: "custom",
        path: ["APP_URL"],
        message: "Listing AI requires a public HTTPS application URL",
      });
    }

    if (value.NODE_ENV === "production") {
      refuseMercadoPagoStandInsInProduction(value, context);
      refuseAsaasStandInsInProduction(value, context);
    }
  });

export type WorkerEnvironment = z.infer<typeof workerEnvironmentSchema>;

export const environment: WorkerEnvironment = parseEnvironment(
  workerEnvironmentSchema,
  process.env,
);
