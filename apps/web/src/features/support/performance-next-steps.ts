/*
 * "Precisa de você" lists the steps that bring a target back first, then what else waits in the
 * queue. A step is built from a queue item (the late tickets, a person who needs support, the
 * subject that rose), so that item is left out of the queue list instead of showing twice.
 */

interface QueueItemLike {
  readonly kind: string;
}

interface StepLike {
  readonly key: string;
}

function agentIdOf(item: QueueItemLike): string | undefined {
  if (!("agentId" in item)) return undefined;
  return typeof item.agentId === "string" ? item.agentId : undefined;
}

/** Which step, by key, already speaks for this queue item; null when none does. */
function stepKeyFor(item: QueueItemLike, isFirstRising: boolean): string | null {
  if (item.kind === "overdue") return "overdue";
  if (item.kind === "rising_subject") return isFirstRising ? "rising" : null;
  if (item.kind !== "needs_support") return null;
  const agentId = agentIdOf(item);
  return agentId === undefined ? null : `support-${agentId}`;
}

/** The queue items no step already covers, in their order. */
export function remainingQueueItems<Item extends QueueItemLike>(
  items: readonly Item[],
  steps: readonly StepLike[],
): Item[] {
  const stepKeys = new Set(steps.map((step) => step.key));
  const firstRising = items.findIndex((item) => item.kind === "rising_subject");
  return items.filter((item, index) => {
    const key = stepKeyFor(item, index === firstRising);
    return key === null || !stepKeys.has(key);
  });
}
