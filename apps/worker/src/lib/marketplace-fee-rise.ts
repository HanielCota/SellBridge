import type { Cents } from "@sellbridge/shared/money";

/** Rounding and small shipping changes are not worth a notice. */
const FEE_RISE_NOISE_CENTS = 50;

/** Whether one sale now pays the marketplace noticeably more than it used to. */
export function isFeeRise(fees: { beforeCents: Cents; nowCents: Cents }): boolean {
  return fees.nowCents - fees.beforeCents > FEE_RISE_NOISE_CENTS;
}
