import { setTimeout as sleep } from "node:timers/promises";
import { createDatabase } from "@sellbridge/database/client";
import { findStaleListingRemovals } from "@sellbridge/database/repositories/listing-removal";
import {
  acceptReleasedShipments,
  cancelOverdueOutOfStockParcels,
  deliverOrderMessageNotice,
  findFeeQuotes,
  findMercadoLivreFeeAccess,
  findProductFeeProfile,
  listPendingSupplierIds,
  orderMessageMoments,
  runSupplierApprovalCheck,
  saveFeeQuotes,
} from "@sellbridge/database/repositories";
import {
  createMercadoLivreRatesReader,
  getMercadoLivreShipping,
  readShopeeParcelStage,
  parseMercadoLivreNotice,
  readMercadoLivreAccountAddresses,
  readMercadoLivreBuyerBilling,
  readMercadoLivreSaleInvoice,
  readMercadoLivreSalePayments,
  readMercadoLivreClaim,
  readMercadoLivreItemState,
  readMercadoLivreQuestion,
  searchMercadoLivreUnansweredQuestions,
  sendMercadoLivreSaleInvoice,
  readMercadoLivreShipmentOrders,
  readShopeeBuyerBilling,
  readShopeeItemStanding,
  readShopeeSaleInvoice,
  readShopeeSalePayments,
  searchMercadoLivreClaims,
  uploadShopeeSaleInvoice,
  type ConnectorRegistry,
  type ShopeeConfig,
  type FetchLike,
  type MercadoLivreConfig,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { createBlingRateLimiter, type BlingAppCredentials } from "@sellbridge/marketplaces/bling";
import { asaasSettingsFrom } from "@sellbridge/payments/asaas";
import { mercadoPagoSettingsFrom } from "@sellbridge/payments/mercado-pago";
import { createRedisSlotStore } from "@sellbridge/shared/redis-slots";
import { createTokenCipher } from "@sellbridge/shared/token-cipher";
import { createCnpjLookup } from "@sellbridge/shared/cnpj-lookup";
import { feeScheduleFrom } from "@sellbridge/shared/fee-schedule";
import { installErrorAlerts } from "@sellbridge/shared/error-alerts";
import { installProcessSafetyNet } from "@sellbridge/shared/process-safety-net";
import { installProblemRecorder } from "@sellbridge/database/problem-recorder";
import { installLogStore, type LogStore } from "@sellbridge/database/log-store";
import { installLogTraceStamping } from "@sellbridge/shared/log-trace";
import { installPortugueseZodMessages } from "@sellbridge/shared/zod-messages";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { createMailer } from "@sellbridge/shared/mailer";
import { createEmailQuota } from "@sellbridge/shared/email-quota";
import { createRedisEmailQuotaStore } from "@sellbridge/shared/redis-email-quota-store";
import {
  AUTO_FORWARD_JOB_OPTIONS,
  autoForwardAfterDecisionJobId,
  autoForwardAfterReconnectionJobId,
  autoForwardJobId,
  enqueueStoreOrderCatchUpJob,
  enqueueWebhookEventJob,
  ERP_STOCK_JOB_NAMES,
  ERP_STOCK_JOB_OPTIONS,
  erpStockCheckJobId,
  erpStockSupplierJobSchema,
  LISTING_REMOVAL_JOB_OPTIONS,
  listingRemovalJobId,
  ORDER_CHECK_JOB_OPTIONS,
  type OrderCheckJob,
  orderCheckJobId,
  orderCheckJobSchema,
  pingQueueConnection,
  LABEL_FILE_RETENTION_JOB_NAME,
  PUBLISH_JOB_OPTIONS,
  QUEUE_NAMES,
  releaseFinishedJob,
  RETURN_DEADLINES_JOB_NAME,
  STOCK_SYNC_JOB_NAME,
  STOCK_SYNC_JOB_OPTIONS,
} from "@sellbridge/shared/queues";
import { withDeadline } from "@sellbridge/shared/deadline";
import { Queue, UnrecoverableError, Worker } from "bullmq";
import { startHealthServer } from "./health.ts";
import { isLastAttempt, toJobContext } from "./lib/job-context.ts";
import { inJobTrace, tracedWorker } from "./lib/traced-worker.ts";
import { reportJobFailure } from "./lib/job-failure-report.ts";
import { createRunningJobs } from "./lib/running-jobs.ts";
import { createRateLimiter } from "./lib/rate-limiter.ts";
import { recurringJobTemplate } from "./lib/recurring-job.ts";
import { environment } from "./environment.ts";
import { createPublishListingProcessor } from "./processors/publish-listing.ts";
import { aiCoverWhenConfigured } from "./processors/listing-ai-cover.ts";
import { aiTextWhenConfigured } from "./processors/listing-ai-text.ts";
import { createListingAiDraftProcessor } from "./processors/listing-ai-draft.ts";
import {
  LEFTOVER_COVER_LISTINGS_JOB,
  settleLeftoverCoverListings,
} from "./processors/leftover-cover-listings.ts";
import { createPublishRecoveryProcessor, type RecoveryJob } from "./processors/publish-recovery.ts";
import { processStoreSetupProfiles } from "./processors/store-setup-profiles.ts";
import { processStoreSetupDiscounts } from "./processors/store-setup-discounts.ts";
import { trackStoreSetupProgress } from "./processors/store-setup-progress.ts";
import { createPartnerWebhookProcessor } from "./processors/partner-webhooks.ts";
import { createAutoForwardProcessor } from "./processors/order-auto-forward.ts";
import { createResellerPricingReader } from "./lib/reseller-pricing.ts";
import {
  createMarketplaceFeeCheckProcessor,
  MARKETPLACE_FEE_CHECK_JOB,
  MARKETPLACE_FEE_CHECK_SCHEDULE,
} from "./processors/marketplace-fee-check.ts";
import { createSaleLossCheck } from "./processors/sale-loss-check.ts";
import { createStockPriceSyncProcessor } from "./processors/stock-price-sync.ts";
import { createAsaasPaymentProcessor } from "./processors/asaas-payments.ts";
import {
  createPlatformFeeCheckProcessor,
  PLATFORM_FEE_CHECK_EVERY_IN_MS,
  PLATFORM_FEE_CHECK_JOB,
} from "./processors/platform-fee-check.ts";
import {
  createPlanChargesProcessor,
  PLAN_CHARGES_EVERY_IN_MS,
  PLAN_CHARGES_JOB,
} from "./processors/plan-charges.ts";
import { runPaymentRounds } from "./processors/payment-rounds.ts";
import { createSupplierPaymentProcessor } from "./processors/supplier-payments.ts";
import { createReturnDeadlinesProcessor } from "./processors/return-deadlines.ts";
import { createTicketAutoCloseProcessor } from "./processors/ticket-auto-close.ts";
import { createLabelFileRetentionProcessor } from "./processors/label-file-retention.ts";
import { createServerLogRetentionProcessor } from "./processors/server-log-retention.ts";
import { createSupplierApprovalProcessor } from "./processors/supplier-approval.ts";
import { createSupplierAutoAcceptProcessor } from "./processors/supplier-auto-accept.ts";
import { createLateParcelSettler } from "./processors/late-parcels.ts";
import { createBuyerAddressCheckProcessor } from "./processors/buyer-address-check.ts";
import { createTokenRefreshProcessor } from "./processors/token-refresh.ts";
import {
  EXPIRED_STORE_RECOVERY_JOB,
  recoverExpiredStores,
} from "./processors/expired-store-recovery.ts";
import {
  createErpTokenRefreshProcessor,
  runTokenRefreshes,
} from "./processors/erp-token-refresh.ts";
import { createErpCatalogExportProcessor } from "./processors/erp-catalog-export.ts";
import { createErpCatalogReadProcessor } from "./processors/erp-catalog-read.ts";
import { createErpInvoiceProcessor } from "./processors/erp-invoice-issue.ts";
import { postDueErpStockEntries, postDueErpStockExits } from "./processors/erp-stock-exit.ts";
import {
  checkAllErpStock,
  checkSupplierErpStock,
  refreshSupplierErpStock,
  type ErpStockSyncDependencies,
} from "./processors/erp-stock-sync.ts";
import { createResellerInvoiceReadProcessor } from "./processors/reseller-invoice-read.ts";
import { resolveStoreCredentials, storeRateKey } from "./lib/store-access.ts";
import { createSupplierBuyerBillingReader } from "./lib/buyer-billing.ts";
import { resellerBlingClient } from "./processors/erp-bling-client.ts";
import type { ResellerSaleIssueDependencies } from "./processors/reseller-sale-issue.ts";
import { createNotificationDeliveryProcessor } from "./processors/notification-delivery.ts";
import { blingInvoiceFileReader, createInvoiceAttachments } from "./lib/invoice-attachments.ts";
import { createDeletedStorePauseProcessor } from "./processors/deleted-store-pause.ts";
import { createListingRemovalProcessor } from "./processors/listing-removal.ts";
import { createOrderMessageFollowUpProcessor } from "./processors/order-message-follow-up.ts";
import { createWebhookDeliveryProcessor } from "./processors/webhook-delivery.ts";
import { createShipmentTrackingProcessor } from "./processors/shipment-tracking.ts";
import { createClaimSweepProcessor } from "./processors/marketplace-claim-sweep.ts";
import { createQuestionSweepProcessor } from "./processors/buyer-question-sweep.ts";
import {
  checkStoreOrders,
  createOrderCheckDispatcher,
  ORDER_CHECK_DISPATCH_INTERVAL_IN_MS,
  ORDER_CHECK_DISPATCH_JOB,
  ORDER_CHECK_MARKETPLACES,
  ORDER_CHECK_WINDOW_IN_MS,
} from "./processors/order-check.ts";
import { createRedisUnchangedReads } from "./lib/unchanged-reads.ts";
import type { NoticeReaders } from "./processors/marketplace-notice.ts";
import { createWebhookEventProcessor } from "./processors/webhook-event.ts";
import {
  createWebhookEventPruneProcessor,
  createWebhookEventSweepProcessor,
} from "./processors/webhook-event-sweep.ts";

function createQueues(connection: { url: string; maxRetriesPerRequest: null }) {
  return {
    publish: new Queue(QUEUE_NAMES.publishListing, { connection }),
    listingRemoval: new Queue(QUEUE_NAMES.listingRemoval, { connection }),
    stock: new Queue(QUEUE_NAMES.stockPriceSync, { connection }),
    autoForward: new Queue(QUEUE_NAMES.orderAutoForward, { connection }),
    webhookEvents: new Queue(QUEUE_NAMES.webhookEvents, { connection }),
    tokenRefresh: new Queue(QUEUE_NAMES.tokenRefresh, { connection }),
    webhookDelivery: new Queue(QUEUE_NAMES.webhookDelivery, { connection }),
    publishRecovery: new Queue(QUEUE_NAMES.publishRecovery, { connection }),
    webhookSweep: new Queue(QUEUE_NAMES.webhookEventSweep, { connection }),
    ticketClose: new Queue(QUEUE_NAMES.ticketAutoClose, { connection }),
    serverLogRetention: new Queue(QUEUE_NAMES.serverLogRetention, { connection }),
    shipmentTracking: new Queue(QUEUE_NAMES.shipmentTracking, { connection }),
    claimSweep: new Queue(QUEUE_NAMES.marketplaceClaimSweep, { connection }),
    questionSweep: new Queue(QUEUE_NAMES.buyerQuestionSweep, { connection }),
    notifications: new Queue(QUEUE_NAMES.notificationDelivery, { connection }),
    erpInvoices: new Queue(QUEUE_NAMES.erpInvoiceIssue, { connection }),
    erpStock: new Queue(QUEUE_NAMES.erpStockSync, { connection }),
    supplierPayments: new Queue(QUEUE_NAMES.supplierPayments, { connection }),
    supplierApproval: new Queue(QUEUE_NAMES.supplierApproval, { connection }),
    supplierAutoAccept: new Queue(QUEUE_NAMES.supplierAutoAccept, { connection }),
    buyerAddressCheck: new Queue(QUEUE_NAMES.buyerAddressCheck, { connection }),
    feeCheck: new Queue(QUEUE_NAMES.marketplaceFeeCheck, { connection }),
    orderCheck: new Queue(QUEUE_NAMES.orderCheck, { connection }),
  };
}

/** The Bling app keys, or null while they are not set: ERP jobs then do nothing. */
function blingCredentials(): BlingAppCredentials | null {
  const clientId = environment.BLING_CLIENT_ID;
  const clientSecret = environment.BLING_CLIENT_SECRET;
  if (clientId === undefined || clientSecret === undefined) {
    return null;
  }
  return { clientId, clientSecret };
}

/** Test entry points only. */
export interface WorkerOptions {
  /** Where the purchase address checks read Mercado Livre instead of the real API. */
  accountAddressFetch?: FetchLike;
  /** Where the Bling stock sync calls Bling instead of the real API (the browser tests). */
  erpStockFetch?: FetchLike;
  /** Where the direct Shopee calls go instead of the real API (the local demo). */
  shopeeFetch?: FetchLike;
}

function createContext(connectors: ConnectorRegistry, options: WorkerOptions) {
  const connection = { url: environment.REDIS_URL, maxRetriesPerRequest: null };
  const queues = createQueues(connection);
  return {
    connection,
    /** Aborted on SIGTERM: long sweeps start no new item, so the deploy cuts nothing mid-call. */
    stopping: new AbortController(),
    connectors,
    queues,
    /** The Bling quota is per account and shared with the web app: its slots live in Redis. */
    blingLimiter: createBlingRateLimiter({
      sharedSlots: createRedisSlotStore(queues.erpInvoices, "bling"),
    }),
    database: createDatabase(environment.DATABASE_URL),
    /** Bling renewal locks wait on Bling: they must not take connections from the main pool. */
    refreshLockDatabase: createDatabase(environment.DATABASE_URL, {
      maxConnections: 2,
      applicationName: "sellbridge-erp-refresh-lock",
    }),
    cipher: createTokenCipher(environment.TOKEN_ENCRYPTION_KEY),
    acquireRateLimit: createRateLimiter({ tokensPerInterval: 5, intervalMilliseconds: 1000 })
      .acquire,
    sendEmail: createMailer({
      apiKey: environment.RESEND_API_KEY,
      from: environment.EMAIL_FROM,
      production: environment.NODE_ENV === "production",
      // The same counters the web app uses: the allowance is of the product, not of a process.
      quota: createEmailQuota({
        store: createRedisEmailQuotaStore(queues.notifications),
        recipientKeySecret: environment.TOKEN_ENCRYPTION_KEY,
        limits: {
          accountDaily: environment.EMAIL_ACCOUNT_DAILY_CAP,
          accountPerRecipientDaily: environment.EMAIL_ACCOUNT_DAILY_CAP_PER_RECIPIENT,
          generalDaily: environment.EMAIL_DAILY_CAP,
          generalPerRecipientDaily: environment.EMAIL_DAILY_CAP_PER_RECIPIENT,
        },
      }),
    }),
    mercadoLivreConfig: {
      clientId: environment.MERCADO_LIVRE_CLIENT_ID ?? "",
      clientSecret: environment.MERCADO_LIVRE_CLIENT_SECRET ?? "",
    },
    shopeeConfig: {
      partnerId: environment.SHOPEE_PARTNER_ID,
      partnerKey: environment.SHOPEE_PARTNER_KEY,
      sandbox: environment.SHOPEE_SANDBOX,
      ...(options.shopeeFetch === undefined ? {} : { fetchImplementation: options.shopeeFetch }),
    } satisfies ShopeeConfig,
    accountAddressFetch: options.accountAddressFetch,
    erpStockFetch: options.erpStockFetch,
  };
}

type WorkerContext = ReturnType<typeof createContext>;

async function requestStockSync(context: WorkerContext): Promise<void> {
  await withDeadline(
    context.queues.stock.add(STOCK_SYNC_JOB_NAME, {}, STOCK_SYNC_JOB_OPTIONS),
    3000,
    "Sincronização do estoque",
  );
}

async function requestAutoForward(
  context: WorkerContext,
  orderId: string,
  jobId = autoForwardJobId(orderId),
): Promise<void> {
  if (!environment.AUTO_FORWARD_ENABLED) return;
  await withDeadline(
    context.queues.autoForward.add(
      "forward-paid-order",
      { orderId },
      { ...AUTO_FORWARD_JOB_OPTIONS, jobId },
    ),
    3000,
    "Encaminhamento automático",
  );
}

/** `decidedAt`: the marketplace kept a sale whose first job waited, so it needs a new one. */
async function requestSaleForward(
  context: WorkerContext,
  orderId: string,
  decidedAt?: Date,
): Promise<void> {
  if (decidedAt === undefined) {
    return requestAutoForward(context, orderId);
  }
  return requestAutoForward(context, orderId, autoForwardAfterDecisionJobId(orderId, decidedAt));
}

function marketplaceWorkers(context: WorkerContext): Worker[] {
  const { database, connectors, cipher, acquireRateLimit, connection } = context;
  const options = {
    database,
    connectors,
    cipher,
    acquireRateLimit,
    safetyUnits: environment.STOCK_SAFETY_UNITS,
    showcaseUnits: environment.SHOPEE_SHOWCASE_UNITS,
    stopSignal: context.stopping.signal,
  };
  const deepSeekApiKey = environment.LISTING_AI_DEEPSEEK_API_KEY;
  const openAiApiKey = environment.LISTING_AI_OPENAI_API_KEY;
  const keys =
    deepSeekApiKey === undefined || openAiApiKey === undefined
      ? null
      : { deepSeekApiKey, openAiApiKey };
  const processListingAiDraft = createListingAiDraftProcessor({ database, keys });
  const runDraft = async (draftId: string, textAttempt?: number) =>
    processListingAiDraft({ data: { draftId }, attemptsMade: 0, maxAttempts: 1 }, textAttempt);
  const processPublish = createPublishListingProcessor({
    ...options,
    aiCover: aiCoverWhenConfigured(keys, {
      database,
      appUrl: environment.APP_URL,
      runDraft,
    }),
    aiText: aiTextWhenConfigured(keys, { database, runDraft }),
  });
  const processStock = createStockPriceSyncProcessor(options);
  const processDeletedStorePause = createDeletedStorePauseProcessor({ connectors, cipher });
  return [
    tracedWorker(
      QUEUE_NAMES.listingAiDraft,
      async (job) => processListingAiDraft(toJobContext(job)),
      { connection, concurrency: environment.WORKER_CONCURRENCY },
    ),
    tracedWorker(QUEUE_NAMES.publishListing, async (job) => processPublish(toJobContext(job)), {
      connection,
      concurrency: environment.WORKER_CONCURRENCY,
      limiter: { max: 20, duration: 1000 },
    }),
    tracedWorker(QUEUE_NAMES.stockPriceSync, async () => processStock(), {
      connection,
      concurrency: 1,
    }),
    tracedWorker(
      QUEUE_NAMES.deletedStorePause,
      async (job) => processDeletedStorePause(toJobContext(job)),
      { connection, concurrency: 1 },
    ),
    listingRemovalWorker(context),
    tracedWorker(QUEUE_NAMES.tokenRefresh, createTokenRefreshJob(context), {
      connection,
      concurrency: 1,
    }),
  ];
}

/** Ends deleted publications on the marketplace once their undo window is over. */
function listingRemovalWorker(context: WorkerContext): Worker {
  const { database, connectors, cipher, acquireRateLimit, connection } = context;
  const processListingRemoval = createListingRemovalProcessor({
    database,
    connectors,
    cipher,
    acquireRateLimit,
  });
  return tracedWorker(
    QUEUE_NAMES.listingRemoval,
    async (job) => processListingRemoval(toJobContext(job)),
    { connection, concurrency: 2 },
  );
}

/** The token queue: the periodic store and ERP renewals, and the jobs that run a single time. */
function createTokenRefreshJob(context: WorkerContext) {
  const { database, connectors, cipher } = context;
  const processRefresh = createTokenRefreshProcessor({ database, connectors, cipher });
  const processErpRefresh = createErpTokenRefreshProcessor({
    database,
    refreshLockDatabase: context.refreshLockDatabase,
    cipher,
    blingCredentials: blingCredentials(),
    fetchImplementation: fetch,
  });
  return async (job: { name: string }) => {
    if (job.name === EXPIRED_STORE_RECOVERY_JOB) {
      return recoverExpiredStores({
        database,
        connectors,
        cipher,
        requestCatchUp: async (catchUp) =>
          enqueueStoreOrderCatchUpJob(context.queues.webhookEvents, catchUp),
      });
    }
    if (job.name === LEFTOVER_COVER_LISTINGS_JOB) {
      return settleLeftoverCoverListings({
        database,
        cipher,
        acquireRateLimit: context.acquireRateLimit,
        readStanding: async (store, reference) =>
          readShopeeItemStanding(context.shopeeConfig, store, reference),
      });
    }
    return runTokenRefreshes({ stores: processRefresh, erp: processErpRefresh });
  };
}

/** Runs one ERP stock job by name: the periodic round, a full check or a notice's read. */
async function runErpStockJob(
  dependencies: ErpStockSyncDependencies,
  job: { name: string; data: unknown },
): Promise<unknown> {
  if (job.name === ERP_STOCK_JOB_NAMES.checkAll) {
    return checkAllErpStock(dependencies);
  }
  if (job.name === ERP_STOCK_JOB_NAMES.postExits) {
    // The same minute's sweep posts the returns' entries: both are SellBridge's own movements.
    const exits = await postDueErpStockExits(dependencies);
    const entries = await postDueErpStockEntries(dependencies);
    return { exits, entries };
  }
  const { supplierId } = erpStockSupplierJobSchema.parse(job.data);
  if (job.name === ERP_STOCK_JOB_NAMES.checkSupplier) {
    return checkSupplierErpStock(dependencies, supplierId);
  }
  if (job.name === ERP_STOCK_JOB_NAMES.refreshSupplier) {
    return refreshSupplierErpStock(dependencies, supplierId);
  }
  throw new Error(`Unknown ERP stock job: ${job.name}`);
}

/** Stock of Bling-linked products: several suppliers at once, each within its own Bling quota. */
function erpStockWorker(
  context: WorkerContext,
  erpDependencies: Omit<ErpStockSyncDependencies, "requestListingSync" | "enqueueSupplierCheck">,
): Worker {
  const dependencies: ErpStockSyncDependencies = {
    ...erpDependencies,
    fetchImplementation: context.erpStockFetch ?? erpDependencies.fetchImplementation,
    requestListingSync: async () => requestStockSync(context),
    enqueueSupplierCheck: async (supplierId) => {
      await context.queues.erpStock.add(
        ERP_STOCK_JOB_NAMES.checkSupplier,
        { supplierId },
        { ...ERP_STOCK_JOB_OPTIONS, jobId: erpStockCheckJobId({ supplierId }) },
      );
    },
  };
  return tracedWorker(QUEUE_NAMES.erpStockSync, async (job) => runErpStockJob(dependencies, job), {
    connection: context.connection,
    concurrency: 3,
  });
}

const RECONNECT_STORE = "Conecte a loja de novo em Lojas para continuar.";

/** The reseller's own Bling issuing its sale note, with the marketplace calls it needs. */
function resellerSaleIssueDependencies(context: WorkerContext): ResellerSaleIssueDependencies {
  const { database, cipher, mercadoLivreConfig, shopeeConfig } = context;
  const credentials = blingCredentials();
  const storeOf = (work: { store: Parameters<typeof resolveStoreCredentials>[1] }) => {
    const store = resolveStoreCredentials(cipher, work.store);
    if (store === null) {
      throw conflictError(RECONNECT_STORE);
    }
    return store;
  };
  return {
    database,
    clientFor: (tenantId) =>
      credentials === null
        ? null
        : resellerBlingClient(
            {
              database,
              refreshLockDatabase: context.refreshLockDatabase,
              cipher,
              blingCredentials: credentials,
              limiter: context.blingLimiter,
              fetchImplementation: fetch,
            },
            tenantId,
          ),
    readBuyerBilling: async (work) =>
      isShopeeStore(work)
        ? readShopeeBuyerBilling(shopeeConfig, storeOf(work), work.externalOrderId)
        : readMercadoLivreBuyerBilling(mercadoLivreConfig, storeOf(work), work.externalOrderId),
    readSalePayments: async (work) =>
      isShopeeStore(work)
        ? readShopeeSalePayments(shopeeConfig, storeOf(work), work.externalOrderId)
        : readMercadoLivreSalePayments(mercadoLivreConfig, storeOf(work), work.externalOrderId),
    readAttachedInvoice: async (work) =>
      isShopeeStore(work)
        ? readShopeeSaleInvoice(shopeeConfig, storeOf(work), work.externalOrderId)
        : null,
    sendSaleInvoice: async (work, note) => {
      const send = { orderId: work.externalOrderId, accessKey: note.accessKey, xml: note.xml };
      if (!isShopeeStore(work)) {
        await sendMercadoLivreSaleInvoice(mercadoLivreConfig, storeOf(work), send);
        return;
      }
      const outcome = await uploadShopeeSaleInvoice(shopeeConfig, storeOf(work), send);
      logger.info("reseller_invoice.shopee_upload", { storeId: work.store.id, outcome });
    },
  };
}

function isShopeeStore(work: { store: { marketplace: string } }): boolean {
  return work.store.marketplace === "shopee";
}

function createResellerInvoiceReader(context: WorkerContext) {
  const { database, cipher, mercadoLivreConfig, shopeeConfig } = context;
  return createResellerInvoiceReadProcessor({
    database,
    issue: resellerSaleIssueDependencies(context),
    readSaleInvoice: async (due) => {
      if (due.store.marketplace !== "mercado_livre" && !isShopeeStore(due)) {
        return null;
      }

      const store = resolveStoreCredentials(cipher, due.store);
      if (store === null) {
        return null;
      }

      return isShopeeStore(due)
        ? readShopeeSaleInvoice(shopeeConfig, store, due.externalOrderId)
        : readMercadoLivreSaleInvoice(mercadoLivreConfig, store, due.externalOrderId);
    },
  });
}

/** The supplier's catalog sent to its ERP; one at a time, the ERP quota is per account. */
function erpWorkers(context: WorkerContext): Worker[] {
  const dependencies = {
    database: context.database,
    refreshLockDatabase: context.refreshLockDatabase,
    cipher: context.cipher,
    blingCredentials: blingCredentials(),
    limiter: context.blingLimiter,
    fetchImplementation: fetch,
    stopSignal: context.stopping.signal,
  };
  const processExport = createErpCatalogExportProcessor(dependencies);
  const processRead = createErpCatalogReadProcessor(dependencies);
  const processInvoices = createErpInvoiceProcessor({
    ...dependencies,
    readBuyerBilling: createSupplierBuyerBillingReader(context),
  });
  const readResellerInvoices = createResellerInvoiceReader(context);
  return [
    erpStockWorker(context, dependencies),
    tracedWorker(
      QUEUE_NAMES.erpCatalogExport,
      async (job) => processExport(job.data, { isLast: isLastAttempt(job) }),
      {
        connection: context.connection,
        concurrency: 1,
      },
    ),
    tracedWorker(QUEUE_NAMES.erpCatalogRead, async (job) => processRead(job.data), {
      connection: context.connection,
      concurrency: 2,
    }),
    // The reseller's note comes first: in venda à ordem the supplier's notes reference it.
    tracedWorker(
      QUEUE_NAMES.erpInvoiceIssue,
      async () => ({
        resellerNotes: await readResellerInvoices(),
        ...(await processInvoices()),
      }),
      {
        connection: context.connection,
        concurrency: 1,
      },
    ),
  ];
}

/**
 * Shipment, claim, question and item notifications, read with Mercado Livre's API; other marketplaces
 * send none. Questions are read only while BUYER_QUESTIONS_ENABLED is on.
 */
function mercadoLivreNoticeReaders(config: MercadoLivreConfig): NoticeReaders {
  const questions = environment.BUYER_QUESTIONS_ENABLED
    ? {
        readQuestion: async (store: StoreCredentials, questionId: string) =>
          readMercadoLivreQuestion(config, store, questionId),
      }
    : {};
  return {
    ...questions,
    parseNotice: (marketplace, topic, rawPayload) =>
      marketplace === "mercado_livre" ? parseMercadoLivreNotice(topic, rawPayload) : null,
    readShipmentOrders: async (store, shipmentId) =>
      readMercadoLivreShipmentOrders(config, store, shipmentId),
    readShipping: async (store, externalOrderId) =>
      getMercadoLivreShipping(config, store, externalOrderId),
    readClaim: async (store, claimId) => readMercadoLivreClaim(config, store, claimId),
    readItemState: async (store, itemId) => readMercadoLivreItemState(config, store, itemId),
  };
}

/** What both loss checks share: the site's own price floor and the pause's stock sync. */
function lossCheckDependencies(context: WorkerContext) {
  return {
    database: context.database,
    schedule: feeScheduleFrom(environment),
    readResellerPricing: createResellerPricingReader(context.database, context.cipher, environment),
    requestStockSync: async () => requestStockSync(context),
  };
}

function saleLossCheckOf(context: WorkerContext) {
  return createSaleLossCheck(lossCheckDependencies(context));
}

/** The monthly check that live prices still pay what the marketplaces charge. */
function feeCheckWorker(context: WorkerContext): Worker {
  const { database, cipher } = context;
  const dependencies = lossCheckDependencies(context);
  const processFeeCheck = createMarketplaceFeeCheckProcessor({
    ...dependencies,
    stopSignal: context.stopping.signal,
    readRates: createMercadoLivreRatesReader({
      config: context.mercadoLivreConfig,
      schedule: dependencies.schedule,
      decrypt: (value) => cipher.decrypt(value),
      findStores: async (tenantId, storeIds, now) =>
        findMercadoLivreFeeAccess(database, tenantId, storeIds, now),
      findProfile: async (productId) => findProductFeeProfile(database, productId),
      findQuotes: async (storeId, quoteKeys) => findFeeQuotes(database, storeId, quoteKeys),
      saveQuotes: async (storeId, quotes) => saveFeeQuotes(database, storeId, quotes),
      waitTurn: async (storeId) =>
        context.acquireRateLimit(storeRateKey({ marketplace: "mercado_livre", id: storeId })),
    }),
  });
  return tracedWorker(QUEUE_NAMES.marketplaceFeeCheck, async () => processFeeCheck(), {
    connection: context.connection,
    concurrency: 1,
  });
}

function autoForwardOf(context: WorkerContext) {
  const { database, cipher, mercadoLivreConfig, shopeeConfig, sendEmail } = context;
  return createAutoForwardProcessor({
    database,
    cipher,
    readMercadoLivreParcel: async (store, externalOrderId) => {
      const shipping = await getMercadoLivreShipping(mercadoLivreConfig, store, externalOrderId);
      return { stage: shipping.parcelStage, address: shipping.address };
    },
    readShopeeParcelStage: async (store, externalOrderId) =>
      readShopeeParcelStage(shopeeConfig, store, externalOrderId),
    sendEmail,
    appUrl: environment.APP_URL,
    enabled: environment.AUTO_FORWARD_ENABLED,
  });
}

function orderWorkers(context: WorkerContext): Worker[] {
  const { database, connectors, cipher, connection, mercadoLivreConfig } = context;
  const processWebhook = createWebhookEventProcessor({
    database,
    connectors,
    cipher,
    acquireRateLimit: context.acquireRateLimit,
    requestStockSync: async () => requestStockSync(context),
    requestAutoForward: async (...sale) => requestSaleForward(context, ...sale),
    requestAutoForwardAgain: async (orderId) =>
      requestAutoForward(context, orderId, autoForwardAfterReconnectionJobId(orderId, new Date())),
    checkSaleLoss: saleLossCheckOf(context),
    requestCatchUp: async (job) => enqueueStoreOrderCatchUpJob(context.queues.webhookEvents, job),
    notices: mercadoLivreNoticeReaders(mercadoLivreConfig),
  });
  const processClaimSweep = createClaimSweepProcessor({
    database,
    cipher,
    acquireRateLimit: context.acquireRateLimit,
    readers: mercadoLivreNoticeReaders(mercadoLivreConfig),
    searchClaims: async (store, filter) =>
      searchMercadoLivreClaims(mercadoLivreConfig, store, filter),
  });
  const processAutoForward = autoForwardOf(context);
  const processTracking = createShipmentTrackingProcessor({
    database,
    cipher,
    readShipping: async (store, externalOrderId) =>
      getMercadoLivreShipping(mercadoLivreConfig, store, externalOrderId),
    requestStockSync: async () => requestStockSync(context),
  });
  return [
    tracedWorker(QUEUE_NAMES.webhookEvents, async (job) => processWebhook(toJobContext(job)), {
      connection,
      concurrency: environment.WORKER_CONCURRENCY,
    }),
    tracedWorker(
      QUEUE_NAMES.orderAutoForward,
      async (job) => processAutoForward(toJobContext(job)),
      {
        connection,
        concurrency: environment.WORKER_CONCURRENCY,
      },
    ),
    tracedWorker(QUEUE_NAMES.shipmentTracking, async () => processTracking(), {
      connection,
      concurrency: 1,
    }),
    tracedWorker(QUEUE_NAMES.marketplaceClaimSweep, async () => processClaimSweep(), {
      connection,
      concurrency: 1,
    }),
  ];
}

/** Every 30 minutes, each store's waiting buyer questions read again (lost notifications). */
function buyerQuestionWorkers(context: WorkerContext): Worker[] {
  const { database, cipher, connection, mercadoLivreConfig } = context;
  const processQuestionSweep = createQuestionSweepProcessor({
    database,
    cipher,
    acquireRateLimit: context.acquireRateLimit,
    readQuestion: async (store, questionId) =>
      readMercadoLivreQuestion(mercadoLivreConfig, store, questionId),
    searchUnanswered: async (store) =>
      searchMercadoLivreUnansweredQuestions(mercadoLivreConfig, store),
  });
  // The schedule outlives a switch-off in Redis, so the run itself checks the switch.
  const run = async () => (environment.BUYER_QUESTIONS_ENABLED ? processQuestionSweep() : null);
  return [tracedWorker(QUEUE_NAMES.buyerQuestionSweep, run, { connection, concurrency: 1 })];
}

/** A store whose last check still waits or runs is left to it: runs never stack up. */
async function enqueueOrderCheck(
  queue: Queue,
  job: OrderCheckJob,
  delayInMs: number,
): Promise<void> {
  const jobId = orderCheckJobId(job);
  const released = await releaseFinishedJob(queue, jobId);
  if (!released) {
    return;
  }
  await queue.add("check-store", job, { ...ORDER_CHECK_JOB_OPTIONS, jobId, delay: delayInMs });
}

function parseOrderCheckJob(data: unknown): OrderCheckJob {
  const parsed = orderCheckJobSchema.safeParse(data);
  if (!parsed.success) {
    throw new UnrecoverableError("Payload do job de conferência de pedidos inválido");
  }
  return parsed.data;
}

/** Every 15 minutes, each store's recent sales compared with SellBridge's (lost notifications). */
function orderCheckWorkers(context: WorkerContext): Worker[] {
  const { database, connectors, cipher, queues, connection } = context;
  const dispatch = createOrderCheckDispatcher({
    database,
    connectors,
    marketplaces: ORDER_CHECK_MARKETPLACES,
    enqueue: async (job, delayInMs) => enqueueOrderCheck(queues.orderCheck, job, delayInMs),
  });
  const dependencies = {
    database,
    connectors,
    cipher,
    acquireRateLimit: context.acquireRateLimit,
    unchangedReads: createRedisUnchangedReads(queues.orderCheck, ORDER_CHECK_WINDOW_IN_MS),
    requestStockSync: async () => requestStockSync(context),
    requestAutoForward: async (orderId: string, decidedAt?: Date) =>
      requestSaleForward(context, orderId, decidedAt),
    checkSaleLoss: saleLossCheckOf(context),
  };
  return [
    tracedWorker(
      QUEUE_NAMES.orderCheck,
      async (job) =>
        job.name === ORDER_CHECK_DISPATCH_JOB
          ? dispatch()
          : checkStoreOrders(dependencies, parseOrderCheckJob(job.data)),
      { connection, concurrency: 2 },
    ),
  ];
}

/** Release completed job IDs before recovery, so an earlier failed attempt cannot block a retry. */
async function enqueueRecoveredPublications(
  queue: Queue,
  jobs: readonly RecoveryJob[],
): Promise<void> {
  await Promise.all(jobs.map(async ({ jobId }) => releaseFinishedJob(queue, jobId)));
  await queue.addBulk(
    jobs.map(({ data, jobId }) => ({
      name: "publish",
      data,
      opts: { ...PUBLISH_JOB_OPTIONS, jobId },
    })),
  );
}

const WEBHOOK_EVENT_PRUNE_JOB = "prune-webhook-events";
const STORE_SETUP_PROFILES_JOB = "publish-store-setup-profiles";
const STORE_SETUP_DISCOUNTS_JOB = "create-store-setup-discounts";
const STORE_SETUP_PROGRESS_JOB = "track-store-setup-progress";
const PARTNER_WEBHOOKS_JOB = "deliver-partner-webhooks";
const RECOVER_LISTING_REMOVALS_JOB = "recover-listing-removals";

async function recoverListingRemovals({ database, queues }: WorkerContext): Promise<void> {
  // Normal removals reach Redis within the undo window. Wait before dispatching a replacement.
  const staleBefore = new Date(Date.now() - 2 * 60_000);
  const requests = await findStaleListingRemovals(database, staleBefore);
  for (const { tenantId, listingId, requestedAt } of requests) {
    if (requestedAt === null) {
      continue;
    }
    const data = { tenantId, listingId, requestedAt: requestedAt.toISOString() };
    const jobId = listingRemovalJobId(data);
    if (await releaseFinishedJob(queues.listingRemoval, jobId)) {
      await queues.listingRemoval.add("end-listing", data, {
        ...LISTING_REMOVAL_JOB_OPTIONS,
        delay: 0,
        jobId,
      });
    }
  }
}

function recoveryWorkers(context: WorkerContext): Worker[] {
  const { database, queues, connection } = context;
  const processRecovery = createPublishRecoveryProcessor({
    database,
    enqueue: async (jobs) => enqueueRecoveredPublications(queues.publish, jobs),
  });
  const processSweep = createWebhookEventSweepProcessor({
    database,
    enqueue: async (id) => enqueueWebhookEventJob(queues.webhookEvents, id),
  });
  const processPrune = createWebhookEventPruneProcessor({ database });
  const processPartnerWebhooks = createPartnerWebhookProcessor({
    database,
    cipher: context.cipher,
    allowPrivateUrls: environment.WEBHOOK_ALLOW_PRIVATE_URLS,
  });
  return [
    tracedWorker(
      QUEUE_NAMES.publishRecovery,
      async (job) => {
        if (job.name === STORE_SETUP_PROFILES_JOB) {
          return processStoreSetupProfiles(database, context.cipher, context.shopeeConfig);
        }
        if (job.name === STORE_SETUP_DISCOUNTS_JOB) {
          return processStoreSetupDiscounts(database, context.cipher, context.shopeeConfig);
        }
        if (job.name === RECOVER_LISTING_REMOVALS_JOB) {
          return recoverListingRemovals(context);
        }
        if (job.name === STORE_SETUP_PROGRESS_JOB) {
          return trackStoreSetupProgress(database);
        }
        if (job.name === PARTNER_WEBHOOKS_JOB) {
          return processPartnerWebhooks();
        }
        return processRecovery();
      },
      {
        connection,
        concurrency: 1,
      },
    ),
    tracedWorker(
      QUEUE_NAMES.webhookEventSweep,
      async (job) => (job.name === WEBHOOK_EVENT_PRUNE_JOB ? processPrune() : processSweep()),
      { connection, concurrency: 1 },
    ),
  ];
}

function paymentWorkers(context: WorkerContext): Worker[] {
  const { database, cipher, connection } = context;
  const processPayments = createSupplierPaymentProcessor({
    database,
    cipher,
    settings: mercadoPagoSettingsFrom(environment),
    requestStockSync: async () => requestStockSync(context),
  });
  const processAsaasPayments = createAsaasPaymentProcessor({
    database,
    cipher,
    settings: asaasSettingsFrom(environment),
    settleLateParcel: lateParcelSettlerOf(context),
  });
  const processBoth = async () => runPaymentRounds([processPayments, processAsaasPayments]);
  // SellBridge's own money jobs share the queue; any other name is a supplier payment round.
  const platformMoneyJobs: Readonly<Record<string, () => Promise<unknown>>> = {
    [PLATFORM_FEE_CHECK_JOB]: createPlatformFeeCheckProcessor({
      database,
      settings: asaasSettingsFrom(environment),
    }),
    [PLAN_CHARGES_JOB]: createPlanChargesProcessor({
      database,
      settings: asaasSettingsFrom(environment),
    }),
  };
  return [
    tracedWorker(
      QUEUE_NAMES.supplierPayments,
      async (job) => (platformMoneyJobs[job.name] ?? processBoth)(),
      {
        connection,
        concurrency: 1,
      },
    ),
  ];
}

/** The rule for paid parcels not shipped in time, with what reading their sale again needs. */
function lateParcelSettlerOf(context: WorkerContext) {
  return createLateParcelSettler({
    database: context.database,
    cipher: context.cipher,
    connectors: context.connectors,
    acquireRateLimit: context.acquireRateLimit,
    requestStockSync: async () => requestStockSync(context),
    requestAutoForward: async (orderId) => requestAutoForward(context, orderId),
    checkSaleLoss: saleLossCheckOf(context),
    readMercadoLivreShipping: async (store, externalOrderId) =>
      getMercadoLivreShipping(context.mercadoLivreConfig, store, externalOrderId),
  });
}

function accountAddressConfig(context: WorkerContext): MercadoLivreConfig {
  const fetchImplementation = context.accountAddressFetch;
  if (fetchImplementation === undefined) {
    return context.mercadoLivreConfig;
  }
  return { ...context.mercadoLivreConfig, fetchImplementation, retry: { retries: 0 } };
}

/** The daily check that a Mercado Livre store does not buy at its supplier's address. */
function storeAccountWorkers(context: WorkerContext): Worker[] {
  const processChecks = createBuyerAddressCheckProcessor({
    database: context.database,
    cipher: context.cipher,
    acquireRateLimit: context.acquireRateLimit,
    readAddresses: async (store) =>
      readMercadoLivreAccountAddresses(accountAddressConfig(context), store),
  });
  return [
    tracedWorker(QUEUE_NAMES.buyerAddressCheck, async () => processChecks(), {
      connection: context.connection,
      concurrency: 1,
    }),
    feeCheckWorker(context),
  ];
}

function supplierAutoAcceptWorker({ database, connection }: WorkerContext): Worker {
  const processAutoAccept = createSupplierAutoAcceptProcessor({
    acceptReleased: async () => acceptReleasedShipments(database),
    cancelOverdueOutOfStock: async () => cancelOverdueOutOfStockParcels(database, new Date()),
  });
  return tracedWorker(QUEUE_NAMES.supplierAutoAccept, async () => processAutoAccept(), {
    connection,
    concurrency: 1,
  });
}

function deliveryWorkers(context: WorkerContext): Worker[] {
  const { database, cipher, sendEmail, connection } = context;
  const processTickets = createTicketAutoCloseProcessor({ database });
  const processReturns = createReturnDeadlinesProcessor({ database });
  const lookUpCnpj = createCnpjLookup({ baseUrl: environment.CNPJ_LOOKUP_URL });
  const processApprovals = createSupplierApprovalProcessor({
    listPending: async (limit) => listPendingSupplierIds(database, limit),
    check: async (supplierId) => runSupplierApprovalCheck(database, supplierId, { lookUpCnpj }),
  });
  const processWebhooks = createWebhookDeliveryProcessor({
    database,
    cipher,
    allowPrivateUrls: environment.WEBHOOK_ALLOW_PRIVATE_URLS,
  });
  const processNotifications = createNotificationDeliveryProcessor({
    database,
    sendEmail,
    appUrl: environment.APP_URL,
    emailAttachments: createInvoiceAttachments({
      database,
      readFile: blingInvoiceFileReader({
        database,
        refreshLockDatabase: context.refreshLockDatabase,
        cipher,
        blingCredentials: blingCredentials(),
        limiter: context.blingLimiter,
        fetchImplementation: fetch,
      }),
    }),
  });
  const processMessages = createOrderMessageFollowUpProcessor({
    loadMessages: async (shipmentId) => orderMessageMoments(database, shipmentId),
    deliver: async (notice) =>
      deliverOrderMessageNotice({ database, sendEmail, appUrl: environment.APP_URL }, notice),
  });
  return [
    tracedWorker(
      QUEUE_NAMES.ticketAutoClose,
      async (job) => (job.name === RETURN_DEADLINES_JOB_NAME ? processReturns() : processTickets()),
      { connection, concurrency: 1 },
    ),
    tracedWorker(QUEUE_NAMES.supplierApproval, async () => processApprovals(), {
      connection,
      concurrency: 1,
    }),
    tracedWorker(QUEUE_NAMES.webhookDelivery, async () => processWebhooks(), {
      connection,
      concurrency: 1,
    }),
    tracedWorker(QUEUE_NAMES.notificationDelivery, async () => processNotifications(), {
      connection,
      concurrency: 1,
    }),
    tracedWorker(
      QUEUE_NAMES.orderMessageFollowUp,
      async (job) => processMessages(toJobContext(job)),
      { connection, concurrency: environment.WORKER_CONCURRENCY },
    ),
  ];
}

async function scheduleRecurring(queue: Queue, id: string, every: number): Promise<void> {
  await queue.upsertJobScheduler(id, { every }, recurringJobTemplate(id));
}

/** Runs a job a single time: its fixed id stays in the queue, so later boots do not add it again. */
async function queueOnce(queue: Queue, id: string, retryDelayInMs: number): Promise<void> {
  await queue.add(
    id,
    {},
    {
      jobId: id,
      attempts: 3,
      backoff: { type: "exponential", delay: retryDelayInMs },
      removeOnComplete: false,
      removeOnFail: false,
    },
  );
}

async function scheduleQueues(queues: WorkerContext["queues"]): Promise<void> {
  await scheduleRecurring(queues.stock, STOCK_SYNC_JOB_NAME, 15 * 60 * 1000);
  await scheduleRecurring(queues.webhookDelivery, "deliver-outbound-webhooks", 10 * 1000);
  await scheduleRecurring(queues.notifications, "deliver-notifications", 10 * 1000);
  await scheduleRecurring(queues.publishRecovery, "recover-publications", 5 * 60 * 1000);
  await scheduleRecurring(queues.publishRecovery, STORE_SETUP_PROFILES_JOB, 60_000);
  await scheduleRecurring(queues.publishRecovery, STORE_SETUP_DISCOUNTS_JOB, 60_000);
  await scheduleRecurring(queues.publishRecovery, RECOVER_LISTING_REMOVALS_JOB, 60_000);
  await scheduleRecurring(queues.publishRecovery, STORE_SETUP_PROGRESS_JOB, 10_000);
  await scheduleRecurring(queues.publishRecovery, PARTNER_WEBHOOKS_JOB, 5_000);
  await scheduleRecurring(queues.webhookSweep, "sweep-unprocessed-webhook-events", 5 * 60 * 1000);
  await scheduleRecurring(queues.webhookSweep, WEBHOOK_EVENT_PRUNE_JOB, 60 * 60 * 1000);
  await scheduleRecurring(queues.ticketClose, "close-idle-tickets", 60 * 60 * 1000);
  await scheduleRecurring(queues.serverLogRetention, "prune-server-logs", 60 * 60 * 1000);
  await scheduleRecurring(queues.serverLogRetention, LABEL_FILE_RETENTION_JOB_NAME, 60 * 60 * 1000);
  await scheduleRecurring(queues.ticketClose, RETURN_DEADLINES_JOB_NAME, 15 * 60 * 1000);
  await scheduleRecurring(queues.supplierApproval, "check-pending-suppliers", 15 * 60 * 1000);
  await scheduleRecurring(queues.supplierAutoAccept, "accept-released-shipments", 60 * 1000);
  await scheduleRecurring(queues.tokenRefresh, "refresh-expiring-tokens", 10 * 60 * 1000);
  await queueOnce(queues.tokenRefresh, EXPIRED_STORE_RECOVERY_JOB, 60_000);
  // Half an hour lets a store whose access Shopee refused renew before the next try.
  await queueOnce(queues.tokenRefresh, LEFTOVER_COVER_LISTINGS_JOB, 30 * 60_000);
  await scheduleRecurring(queues.shipmentTracking, "track-shipments", 30 * 60 * 1000);
  await scheduleRecurring(
    queues.orderCheck,
    ORDER_CHECK_DISPATCH_JOB,
    ORDER_CHECK_DISPATCH_INTERVAL_IN_MS,
  );
  await scheduleRecurring(queues.claimSweep, "sweep-marketplace-claims", 24 * 60 * 60 * 1000);
  await scheduleRecurring(queues.questionSweep, "sweep-buyer-questions", 30 * 60 * 1000);
  await scheduleRecurring(queues.erpInvoices, "issue-erp-invoices", 2 * 60 * 1000);
  // Lost Bling notices are caught within 15 minutes; see docs/decisions for the quota math.
  await scheduleRecurring(queues.erpStock, ERP_STOCK_JOB_NAMES.checkAll, 15 * 60 * 1000);
  // A sale's exit reaches Bling within a minute, before a check could read the old balance.
  await scheduleRecurring(queues.erpStock, ERP_STOCK_JOB_NAMES.postExits, 60 * 1000);
  await scheduleRecurring(queues.supplierPayments, "reconcile-supplier-payments", 5 * 60 * 1000);
  await scheduleRecurring(
    queues.supplierPayments,
    PLATFORM_FEE_CHECK_JOB,
    PLATFORM_FEE_CHECK_EVERY_IN_MS,
  );
  await scheduleRecurring(queues.supplierPayments, PLAN_CHARGES_JOB, PLAN_CHARGES_EVERY_IN_MS);
  // Hourly, so a day's checks are spread out; each store is due once a day.
  await scheduleRecurring(queues.buyerAddressCheck, "check-buyer-addresses", 60 * 60 * 1000);
  await queues.feeCheck.upsertJobScheduler(
    MARKETPLACE_FEE_CHECK_JOB,
    MARKETPLACE_FEE_CHECK_SCHEDULE,
    recurringJobTemplate(MARKETPLACE_FEE_CHECK_JOB),
  );
}

/** The deploy this worker runs: the commit Coolify builds from, baked in by the Dockerfile. */
function deployVersion(): string {
  const commit = environment.SOURCE_COMMIT;
  return commit === undefined || commit === "" ? "development" : commit;
}

function serverLogRetentionWorker(context: WorkerContext): Worker {
  const processRetention = createServerLogRetentionProcessor({ database: context.database });
  const processLabelFiles = createLabelFileRetentionProcessor({ database: context.database });
  return tracedWorker(
    QUEUE_NAMES.serverLogRetention,
    async (job) =>
      job.name === LABEL_FILE_RETENTION_JOB_NAME ? processLabelFiles() : processRetention(),
    { connection: context.connection, concurrency: 1 },
  );
}

function observeWorkers(workers: readonly Worker[], runningJobs: RunningJobs): void {
  for (const worker of workers) {
    runningJobs.track(worker);
    worker.on("failed", (job, error) =>
      inJobTrace(worker.name, job, () => reportJobFailure(worker.name, job, error)),
    );
    worker.on("error", (error) => logger.error("worker.error", { queue: worker.name, error }));
  }
}

function serveHealth(context: WorkerContext, workers: readonly Worker[]) {
  if (!environment.WORKER_HEALTH_PORT) return null;
  return startHealthServer(environment.WORKER_HEALTH_PORT, [
    {
      name: "worker",
      critical: true,
      run: async () => workers.every((worker) => worker.isRunning()),
    },
    { name: "redis", critical: true, run: async () => pingQueueConnection(context.queues.publish) },
  ]);
}

type RunningJobs = ReturnType<typeof createRunningJobs>;

/** Below Docker's kill (Coolify's default stop grace period is 30 s). */
const SHUTDOWN_GRACE_IN_MS = 25_000;
/** What is left of that margin for the cut jobs' entries to reach the stored history. */
const FORCED_EXIT_FLUSH_IN_MS = 3_000;

/** Names each job the forced exit cuts, so a deploy that interrupted work shows on Problemas. */
async function exitCuttingJobs(signal: string, runningJobs: RunningJobs, logStore: LogStore) {
  logger.error("worker.shutdown_timed_out", { signal, graceMilliseconds: SHUTDOWN_GRACE_IN_MS });
  for (const job of runningJobs.list()) {
    logger.error("worker.job_cut_at_shutdown", { signal, ...job });
  }
  await Promise.race([logStore.flush(), sleep(FORCED_EXIT_FLUSH_IN_MS)]);
  process.exit(1);
}

/** Bound shutdown so BullMQ can return unfinished work before the container's forced exit. */
function registerShutdown(
  context: WorkerContext,
  workers: readonly Worker[],
  {
    healthServer,
    logStore,
    runningJobs,
  }: {
    healthServer: ReturnType<typeof serveHealth>;
    logStore: LogStore;
    runningJobs: RunningJobs;
  },
): void {
  async function shutdown(signal: string): Promise<void> {
    logger.info("worker.stopping", { signal });
    context.stopping.abort();
    const forcedExit = setTimeout(
      () => void exitCuttingJobs(signal, runningJobs, logStore),
      SHUTDOWN_GRACE_IN_MS,
    );
    forcedExit.unref();
    healthServer?.close();
    const closings = await Promise.allSettled([
      ...workers.map(async (worker) => worker.close()),
      ...Object.values(context.queues).map(async (queue) => queue.close()),
    ]);
    for (const closing of closings) {
      if (closing.status === "rejected")
        logger.error("worker.close_failed", { error: closing.reason });
    }
    // The last entries, the shutdown included, reach the history before the pool closes.
    await logStore.flush();
    await context.database.$client.end({ timeout: 5 });
    await context.refreshLockDatabase.$client.end({ timeout: 5 });
    process.exit(0);
  }
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

/** Start with explicit adapters; the normal entry point always supplies the real registry. */
export async function startWorker(
  connectors: ConnectorRegistry,
  options: WorkerOptions = {},
): Promise<void> {
  installErrorAlerts({ webhookUrl: environment.ALERT_WEBHOOK_URL, service: "worker" });
  installProcessSafetyNet({ service: "worker" });
  installPortugueseZodMessages();
  const context = createContext(connectors, options);
  installProblemRecorder(context.database, { service: "worker" });
  installLogTraceStamping();
  const logStore = installLogStore(context.database, {
    service: "worker",
    version: deployVersion(),
  });
  const workers = [
    ...marketplaceWorkers(context),
    ...orderWorkers(context),
    ...buyerQuestionWorkers(context),
    ...orderCheckWorkers(context),
    ...recoveryWorkers(context),
    ...deliveryWorkers(context),
    supplierAutoAcceptWorker(context),
    ...erpWorkers(context),
    ...paymentWorkers(context),
    ...storeAccountWorkers(context),
    serverLogRetentionWorker(context),
  ];
  const runningJobs = createRunningJobs();
  observeWorkers(workers, runningJobs);
  // Expose health before scheduling: a Redis outage must not leave probes waiting for startup.
  const healthServer = serveHealth(context, workers);
  registerShutdown(context, workers, { healthServer, logStore, runningJobs });
  await scheduleQueues(context.queues);
  logger.info("worker.started", { queues: workers.map((worker) => worker.name) });
}
