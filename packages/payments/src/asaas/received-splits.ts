import { z } from "zod";
import { asaasRequest, type AsaasHttpOptions } from "./http.ts";
import { centsFromAsaasValue } from "./money.ts";

/**
 * The splits SellBridge's wallet received: its fee on every supplier charge, whichever account
 * opened it (subaccount or the supplier's own Asaas account).
 * https://docs.asaas.com/reference/listar-splits-recebidos (read 03/12/2026). Sandbox test on
 * 03/12/2026: the `paymentId` filter returned nothing and a charge confirmed as cash has no
 * `confirmedDate`, so the whole list is read, page by page, with no filter.
 */

const PAGE_SIZE = 100;

const receivedSplitSchema = z.object({
  id: z.string().min(1),
  // Kept as text: the reference and the split guide list different status sets.
  status: z.string().min(1),
  cancellationReason: z.string().min(1).nullish(),
  totalValue: z.number().nonnegative(),
  creditDate: z.iso.date().nullish(),
  payment: z.object({ id: z.string().min(1) }).nullish(),
});

const receivedSplitPageSchema = z.object({
  hasMore: z.boolean(),
  data: z.array(receivedSplitSchema),
});

/** One split SellBridge's wallet received, in cents. */
export interface AsaasReceivedSplit {
  readonly splitId: string;
  /** The charge it came from (`pay_...`), as stored in the parcel's `providerPaymentId`. */
  readonly paymentId: string;
  readonly status: string;
  readonly cancellationReason: string | null;
  readonly totalValueCents: number;
  /** When Asaas credited it (`YYYY-MM-DD`), null until then. */
  readonly creditDate: string | null;
}

export interface ReceivedSplitsRead {
  readonly splits: readonly AsaasReceivedSplit[];
  /** False when the page limit stopped the read before the end of the list. */
  readonly complete: boolean;
}

function toReceivedSplit(split: z.infer<typeof receivedSplitSchema>): AsaasReceivedSplit | null {
  const paymentId = split.payment?.id;
  if (paymentId === undefined) {
    return null;
  }
  return {
    splitId: split.id,
    paymentId,
    status: split.status,
    cancellationReason: split.cancellationReason ?? null,
    totalValueCents: centsFromAsaasValue(split.totalValue),
    creditDate: split.creditDate ?? null,
  };
}

/**
 * Reads every split SellBridge's wallet received, with SellBridge's own key, up to `maxPages`
 * pages of 100.
 *
 * @throws {AsaasError} When Asaas refuses the key, cannot be reached or answers something unreadable.
 * @throws {RangeError} When `maxPages` is not a positive integer.
 */
export async function readReceivedSplits(
  http: AsaasHttpOptions,
  input: { apiKey: string; maxPages: number },
): Promise<ReceivedSplitsRead> {
  if (!Number.isInteger(input.maxPages) || input.maxPages < 1) {
    throw new RangeError(`Page limit must be a positive integer: ${input.maxPages}`);
  }
  const splits: AsaasReceivedSplit[] = [];
  for (let page = 0; page < input.maxPages; page += 1) {
    const query = new URLSearchParams({
      offset: String(page * PAGE_SIZE),
      limit: String(PAGE_SIZE),
    });
    // Each page depends on where the last one ended, so the reads run one after the other.
    const answer = await asaasRequest(http, {
      path: `/payments/splits/received?${query.toString()}`,
      schema: receivedSplitPageSchema,
      apiKey: input.apiKey,
    });
    for (const split of answer.data) {
      const read = toReceivedSplit(split);
      if (read !== null) {
        splits.push(read);
      }
    }
    if (!answer.hasMore) {
      return { splits, complete: true };
    }
  }
  return { splits, complete: false };
}
