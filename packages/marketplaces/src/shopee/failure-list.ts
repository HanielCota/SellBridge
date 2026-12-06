import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { shopeeEditLockCause } from "./edit-locks.ts";

/**
 * The calls that change several rows at once answer per row: `failure_list[].failed_reason` says
 * why Shopee refused one (v2.product.update_stock: "Update stock failed, please check failure_list
 * for detailed reason"; v2.product.unlist_item: "Can't unlist item when item is under promotion").
 * It is the only place the reason exists, so support needs it in the log.
 */
const failureRowSchema = z.object({ failed_reason: z.string() });
const refusedBodySchema = z.object({
  response: z.object({ failure_list: z.array(z.unknown()) }),
});

const LOGGED_REASON_COUNT = 10;
const LOGGED_REASON_LENGTH = 300;

/** Shopee's own reasons, cut to fit one log entry; rows that carry no reason are left out. */
export function failedReasons(failureList: readonly unknown[] | null | undefined): string[] {
  return (failureList ?? [])
    .flatMap((row) => {
      const parsed = failureRowSchema.safeParse(row);
      return parsed.success ? [parsed.data.failed_reason] : [];
    })
    .slice(0, LOGGED_REASON_COUNT)
    .map((reason) => reason.replace(/\s+/g, " ").slice(0, LOGGED_REASON_LENGTH));
}

/** The reasons in the `failure_list` of a whole response body, when it carries one. */
export function failedReasonsOfBody(body: unknown): string[] {
  const parsed = refusedBodySchema.safeParse(body);
  return parsed.success ? failedReasons(parsed.data.response.failure_list) : [];
}

/**
 * Records a change Shopee answered without an error but did not make, with its reasons, for
 * support. Returns the lock those reasons name (promotion, holiday mode, reserved stock) as the
 * causes of the error to throw.
 */
export function recordUnconfirmedChange(
  change: { readonly path: string; readonly itemId: number },
  failureList: readonly unknown[] | null | undefined,
): string[] {
  const reasons = failedReasons(failureList);
  logger.warn("shopee.change_unconfirmed", { ...change, failedReasons: reasons });
  const locks = reasons.flatMap((reason) => shopeeEditLockCause("", reason) ?? []);
  return [...new Set(locks)];
}
