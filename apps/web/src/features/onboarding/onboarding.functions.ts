import {
  findOnboardingProfile,
  saveBillingHolder,
  type BillingHolder,
  type OnboardingProfile,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { billingHolderSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";

/** Who invoices go to, and the supplier an older account picked for its first shop. */
export const getOnboardingProfile = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(async ({ context }): Promise<OnboardingProfile> =>
    findOnboardingProfile(database, context.tenantId),
  );

/** First step: a CPF already used by another account is refused with a conflict. */
export const saveOnboardingHolder = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(billingHolderSchema)
  .handler(async ({ context, data }): Promise<BillingHolder> => {
    const holder = await saveBillingHolder(database, context.tenantId, data);
    logger.info("onboarding.holder_saved", { tenantId: context.tenantId });
    return holder;
  });
