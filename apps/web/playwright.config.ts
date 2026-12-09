import { randomBytes } from "node:crypto";
import { availableParallelism } from "node:os";
import { defineConfig, devices } from "@playwright/test";
import { loadRootEnvironmentFile } from "@sellbridge/shared/environment-file";

loadRootEnvironmentFile();
// Browser tests must not inherit payment, mail or alert credentials from a developer's .env.
for (const key of [
  "BILLING_LAUNCHED_AT",
  "BILLING_TRANSITION_ENDS_AT",
  "RESEND_API_KEY",
  "ALERT_WEBHOOK_URL",
  "MERCADO_LIVRE_CLIENT_ID",
  "MERCADO_LIVRE_CLIENT_SECRET",
  "SHOPEE_PARTNER_ID",
  "SHOPEE_PARTNER_KEY",
  "TIKTOK_SHOP_APP_KEY",
  "TIKTOK_SHOP_APP_SECRET",
  "TIKTOK_SHOP_SERVICE_ID",
  "LISTING_AI_DEEPSEEK_API_KEY",
  "LISTING_AI_OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
]) {
  process.env[key] = "";
}
process.env.AUTO_FORWARD_ENABLED = "false";
// Colour and size grids stay off in production until the grid listing is ready; the test
// site turns them on so the supplier's grid form is tested (decision of 19/11/2026).
process.env.PRODUCT_GRID_ENABLED = "true";
// Buyer questions stay off in production until Guilherme turns them on; the test site answers
// them against the Mercado Livre stand-in (decision of 21/11/2026).
process.env.BUYER_QUESTIONS_ENABLED = "true";
// The Bling card shows only with app keys; these fake ones never reach Bling, since the specs
// seed the connection and the catalog read instead of going through Bling.
process.env.BLING_CLIENT_ID = "e2e-bling-client";
process.env.BLING_CLIENT_SECRET = "e2e-bling-secret";
// A test-only value for the admin AI costs tab; production sets its own in Coolify.
process.env.ADMIN_AI_COSTS_PASSWORD = "e2e-ai-costs-password";
process.env.DEVELOPER_EMAILS = "setup-integration@sellbridge.test";

process.env.E2E_MARKETPLACE_SECRET ??= randomBytes(32).toString("hex");

/** Overridable so a second checkout (a parallel worktree) runs its own servers side by side. */
const port = Number(process.env.E2E_PORT ?? 3100);
const workerHealthPort = Number(process.env.E2E_WORKER_HEALTH_PORT ?? 3101);
const appUrl = `http://localhost:${port}`;
/**
 * Plan billing changes every account's limits, so it is on only in a second site, used by the
 * specs in `BILLING_SPECS`; the launch dates put every test account after the transition.
 */
const billingPort = Number(process.env.E2E_BILLING_PORT ?? port + 2);
const billingUrl = `http://localhost:${billingPort}`;
const BILLING_SPECS = /billing-pix.spec.ts$/;

/**
 * E2E queues live in their own Redis database, so a local `pnpm dev` worker
 * (with its own latency and state) never picks up jobs created by the tests.
 */
function isolatedRedisUrl(): string {
  const url = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
  url.pathname = `/${process.env.E2E_REDIS_DB ?? "1"}`;
  return url.toString();
}
const redisUrl = isolatedRedisUrl();

/**
 * Past 4 workers the Vite dev server is the bottleneck: every fresh browser context loads ~2,600
 * unbundled modules on its first page, and 8 workers starting at once pushed each one's first
 * sign-in past the 10s assertion timeout (7 to 10 specs failed together, passed alone). 4 workers
 * ran the same specs green in the same wall time. `--workers` still overrides it.
 */
const MAX_LOCAL_WORKERS = 4;

function localWorkers(): number {
  return Math.max(1, Math.min(MAX_LOCAL_WORKERS, Math.floor(availableParallelism() / 2)));
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // CI keeps Playwright's default (half the cores: 2 on the GitHub runner).
  ...(process.env.CI ? {} : { workers: localWorkers() }),
  timeout: 60_000,
  // The app runs on the Vite dev server, which compiles routes on first hit; with every worker
  // busy, a hydration or loader can pass the 5s default and fail a test that is fine.
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: {
    baseURL: appUrl,
    trace: "retain-on-failure",
    locale: "pt-BR",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: BILLING_SPECS },
    {
      name: "billing",
      use: { ...devices["Desktop Chrome"], baseURL: billingUrl },
      testMatch: BILLING_SPECS,
    },
  ],
  // The test harness intentionally starts two Vite processes with this shared configuration.
  webServer: [
    {
      command: `pnpm exec vite dev --config e2e/vite.config.ts --port ${port} --strictPort --bypass-lock`,
      url: `${appUrl}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { APP_URL: appUrl, BETTER_AUTH_URL: appUrl, REDIS_URL: redisUrl },
    },
    {
      command: `pnpm exec vite dev --config e2e/vite.config.ts --port ${billingPort} --strictPort --bypass-lock`,
      url: `${billingUrl}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        APP_URL: billingUrl,
        BETTER_AUTH_URL: billingUrl,
        REDIS_URL: redisUrl,
        BILLING_LAUNCHED_AT: "2026-01-01T00:00:00Z",
        BILLING_TRANSITION_ENDS_AT: "2026-02-01T00:00:00Z",
      },
    },
    {
      command: "pnpm --filter @sellbridge/worker exec tsx src/testing/start-e2e.ts",
      url: `http://localhost:${workerHealthPort}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        APP_URL: appUrl,
        REDIS_URL: redisUrl,
        WORKER_HEALTH_PORT: String(workerHealthPort),
      },
    },
  ],
});
