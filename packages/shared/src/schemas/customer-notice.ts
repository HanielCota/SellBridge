import { z } from "zod";
import { ONBOARDING_STEPS } from "../domain/customer-health.ts";
import { customerIdSchema } from "./admin.ts";
import { ticketBodySchema, ticketSubjectSchema } from "./support.ts";

/** A message the team writes: becomes a support ticket on the reseller's account. */
const customerNoticeFields = { subject: ticketSubjectSchema, body: ticketBodySchema };

export const customerNoticeSchema = customerIdSchema.extend(customerNoticeFields);
export type CustomerNoticeInput = z.infer<typeof customerNoticeSchema>;

/** Who a group notice goes to: resellers stopped at this first step, optionally of one supplier. */
export const noticeAudienceSchema = z.object({
  step: z.enum(ONBOARDING_STEPS),
  supplier: z.uuid().optional(),
});
export type NoticeAudience = z.infer<typeof noticeAudienceSchema>;

export const groupNoticeSchema = noticeAudienceSchema.extend(customerNoticeFields);
