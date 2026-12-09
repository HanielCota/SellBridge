import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { shopeeAttributeAnswersSchema } from "@sellbridge/shared/shopee-attributes";
import { environment } from "@/lib/server/environment";
import { assertSameOrigin } from "@/lib/server/http";
import { tenantMiddleware } from "@/lib/server/middleware";
import {
  readStoreSetupApproval,
  retryStoreSetupProfile,
  reviewStoreSetupQuestions,
  submitStoreSetupApproval,
} from "./store-setup-approval.server";

export const openStoreSetup = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ token: z.uuid() }))
  .handler(async ({ context, data }) => readStoreSetupApproval(context, data.token));

export const approveStoreSetupPlan = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      token: z.uuid(),
      storeId: z.uuid(),
      products: z
        .array(z.object({ productId: z.uuid(), answers: shopeeAttributeAnswersSchema }))
        .max(5),
    }),
  )
  .handler(async ({ context, data }) => {
    assertSameOrigin(getRequest(), environment.APP_URL);
    await submitStoreSetupApproval(context, data.token, data.storeId, data.products);
  });

export const checkStoreSetupQuestions = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ token: z.uuid(), storeId: z.uuid() }))
  .handler(async ({ context, data }) => {
    assertSameOrigin(getRequest(), environment.APP_URL);
    return reviewStoreSetupQuestions(context, data.token, data.storeId);
  });

export const requeueStoreSetupProfile = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ token: z.uuid() }))
  .handler(async ({ context, data }) => {
    assertSameOrigin(getRequest(), environment.APP_URL);
    await retryStoreSetupProfile(context, data.token);
  });
