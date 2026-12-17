import { z } from "zod";
import { asaasRequest, type AsaasHttpOptions } from "./http.ts";
import { centsFromAsaasValue } from "./money.ts";
import { isPaidCharge, paidOn } from "./subscription-state.ts";
import { asaasSubscriptionChargeSchema } from "./subscriptions.ts";

/**
 * The charges on SellBridge's own Asaas account: the resellers' monthly fees and upgrade
 * differences. https://docs.asaas.com/reference/listar-cobrancas (read 03/12/2026). Sandbox test
 * on 03/12/2026: a card charge stays `CONFIRMED` with no `paymentDate` until Asaas credits it, so
 * a `paymentDate` filter would miss it; the read filters by creation day (`dateCreated[ge]`).
 */

const PAGE_SIZE = 100;

const chargePageSchema = z.object({
  hasMore: z.boolean(),
  data: z.array(asaasSubscriptionChargeSchema),
});

/** One charge of SellBridge's own account, in cents. */
export interface AsaasPlanCharge {
  readonly chargeId: string;
  /** The payer (`cus_...`), as stored in `billing_accounts.customer_id`. */
  readonly customerId: string;
  readonly status: string;
  readonly valueCents: number;
  /** What reached SellBridge's account; null when Asaas did not say. */
  readonly netValueCents: number | null;
  /** `YYYY-MM-DD`. */
  readonly dueDate: string;
  /** The day it was paid (`YYYY-MM-DD`), null while unpaid or once given back. */
  readonly paidOn: string | null;
}

export interface PlanChargesRead {
  readonly charges: readonly AsaasPlanCharge[];
  /** False when the page limit stopped the read before the end of the list. */
  readonly complete: boolean;
}

function toPlanCharge(
  charge: z.infer<typeof asaasSubscriptionChargeSchema>,
): AsaasPlanCharge | null {
  if (charge.customer == null || charge.deleted === true) {
    return null;
  }
  return {
    chargeId: charge.id,
    customerId: charge.customer,
    status: charge.status,
    valueCents: centsFromAsaasValue(charge.value),
    netValueCents: charge.netValue == null ? null : centsFromAsaasValue(charge.netValue),
    dueDate: charge.dueDate,
    paidOn: isPaidCharge(charge) ? paidOn(charge) : null,
  };
}

/**
 * Reads the charges SellBridge's own account created since `createdSince` (`YYYY-MM-DD`), with
 * its own key, up to `maxPages` pages of 100. Deleted charges and charges with no payer are left
 * out.
 *
 * @throws {AsaasError} When Asaas refuses the key, cannot be reached or answers something unreadable.
 * @throws {RangeError} When `maxPages` is not a positive integer or `createdSince` is not a day.
 */
export async function readPlanCharges(
  http: AsaasHttpOptions,
  input: { apiKey: string; createdSince: string; maxPages: number },
): Promise<PlanChargesRead> {
  if (!Number.isInteger(input.maxPages) || input.maxPages < 1) {
    throw new RangeError(`Page limit must be a positive integer: ${input.maxPages}`);
  }
  if (!z.iso.date().safeParse(input.createdSince).success) {
    throw new RangeError(`Creation day must be YYYY-MM-DD: ${input.createdSince}`);
  }
  const charges: AsaasPlanCharge[] = [];
  for (let page = 0; page < input.maxPages; page += 1) {
    const query = new URLSearchParams({
      "dateCreated[ge]": input.createdSince,
      offset: String(page * PAGE_SIZE),
      limit: String(PAGE_SIZE),
    });
    // Each page depends on where the last one ended, so the reads run one after the other.
    const answer = await asaasRequest(http, {
      path: `/payments?${query.toString()}`,
      schema: chargePageSchema,
      apiKey: input.apiKey,
    });
    for (const charge of answer.data) {
      const read = toPlanCharge(charge);
      if (read !== null) {
        charges.push(read);
      }
    }
    if (!answer.hasMore) {
      return { charges, complete: true };
    }
  }
  return { charges, complete: false };
}
