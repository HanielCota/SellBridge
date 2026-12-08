const NANOS_PER_DOLLAR = 1_000_000_000;
const SMALLEST_SHOWN_DOLLARS = 0.0001;

const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
});

export interface AiCostRow {
  readonly descriptionCostUsdNanos: number;
  readonly imageCostUsdNanos: number;
  readonly measuredRequests: number;
  readonly unmeasuredRequests: number;
}

/** A dollar amount from nano-dollars; "—" when nothing was measured, so zero is never guessed. */
export function formatAiCost(nanos: number, hasMeasuredCost: boolean): string {
  if (!hasMeasuredCost || !Number.isFinite(nanos)) {
    return "—";
  }
  const dollars = nanos / NANOS_PER_DOLLAR;
  if (dollars > 0 && dollars < SMALLEST_SHOWN_DOLLARS) {
    return `< ${usd.format(SMALLEST_SHOWN_DOLLARS)}`;
  }
  return usd.format(dollars);
}

export interface AiCostTotal {
  readonly totalUsdNanos: number;
  readonly measuredRequests: number;
  readonly unmeasuredRequests: number;
}

/** The sum of every reseller's row: what the platform spent on AI in the period. */
export function totalAiCost(rows: readonly AiCostRow[]): AiCostTotal {
  let totalUsdNanos = 0;
  let measuredRequests = 0;
  let unmeasuredRequests = 0;
  for (const row of rows) {
    totalUsdNanos += row.descriptionCostUsdNanos + row.imageCostUsdNanos;
    measuredRequests += row.measuredRequests;
    unmeasuredRequests += row.unmeasuredRequests;
  }
  return { totalUsdNanos, measuredRequests, unmeasuredRequests };
}
