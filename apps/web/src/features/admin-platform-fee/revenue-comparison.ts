import { formatCents } from "@sellbridge/shared/money";

const count = new Intl.NumberFormat("pt-BR");
const SAME = "igual ao período anterior";
const AGAINST = "sobre o período anterior";

function assertWhole(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a non-negative integer: ${value}`);
  }
}

/**
 * How an amount moved against the period before: "+R$ 40,00 sobre o período anterior".
 *
 * @throws {RangeError} When either amount is not a non-negative integer of cents.
 */
export function centsComparison(currentCents: number, previousCents: number): string {
  assertWhole(currentCents, "Current cents");
  assertWhole(previousCents, "Previous cents");
  const difference = currentCents - previousCents;
  if (difference === 0) {
    return SAME;
  }
  const sign = difference > 0 ? "+" : "−";
  return `${sign}${formatCents(Math.abs(difference))} ${AGAINST}`;
}

/**
 * How a count moved against the period before: "+3 sobre o período anterior".
 *
 * @throws {RangeError} When either count is not a non-negative integer.
 */
export function countComparison(current: number, previous: number): string {
  assertWhole(current, "Current count");
  assertWhole(previous, "Previous count");
  const difference = current - previous;
  if (difference === 0) {
    return SAME;
  }
  const sign = difference > 0 ? "+" : "−";
  return `${sign}${count.format(Math.abs(difference))} ${AGAINST}`;
}
