import { createServerFn } from "@tanstack/react-start";
import { BILLING_PLAN_IDS } from "@sellbridge/shared/billing";
import { z } from "zod";
import { tenantMiddleware } from "@/lib/server/middleware";
import { billingWriteMiddleware } from "./billing-middleware";
import { isBillingPixPaid } from "./billing-pix.server";
import { billingSummary, findBillingNotice, findPaidDaysLeft } from "./billing.server";
import { cancelSubscription, quoteCancellation } from "./subscription-cancel.server";
import {
  changePaymentMethod,
  changePlan,
  openPendingPayment,
  quotePlanChange,
  startSubscription,
} from "./subscription-actions.server";

const planSchema = z.object({ plan: z.enum(BILLING_PLAN_IDS) });
const methodSchema = z.enum(["pix", "credit_card"]);

export const getBilling = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }) => billingSummary(context.tenantId, context.userId));

export const subscribeBilling = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, billingWriteMiddleware])
  .validator(planSchema.extend({ method: methodSchema }))
  .handler(async ({ context, data }) =>
    startSubscription({ ...context, plan: data.plan, method: data.method }),
  );

export const quoteBillingPlan = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(planSchema)
  .handler(async ({ context, data }) => quotePlanChange({ ...context, plan: data.plan }));

export const changeBillingPlan = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, billingWriteMiddleware])
  .validator(planSchema)
  .handler(async ({ context, data }) => changePlan({ ...context, plan: data.plan }));

export const openBillingPayment = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, billingWriteMiddleware])
  .handler(async ({ context }) => openPendingPayment(context));

/** Whether the plan charge shown in the Pix window was paid, read again every few seconds. */
export const checkBillingPix = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ paymentId: z.string().trim().min(1).max(100) }))
  .handler(async ({ context, data }) =>
    isBillingPixPaid({ ...context, paymentId: data.paymentId }),
  );

export const changeBillingPaymentMethod = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, billingWriteMiddleware])
  .validator(z.object({ method: methodSchema }))
  .handler(async ({ context, data }) => changePaymentMethod({ ...context, method: data.method }));

export const quoteBillingCancellation = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }) => quoteCancellation(context));

/** The paid days the account would lose by deleting it now, for the deletion warning. */
export const getBillingPaidDaysLeft = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }) => findPaidDaysLeft(context.tenantId));

export const cancelBilling = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, billingWriteMiddleware])
  .handler(async ({ context }) => cancelSubscription(context));

/** A payment the reseller must fix, for the dashboard; null when the subscription is fine. */
export const getBillingNotice = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }) => findBillingNotice(context.tenantId));
