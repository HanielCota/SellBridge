import type { LabelMarketplace } from "./forward-steps";

export const LABEL_WAIT_INTERVAL_IN_MS = 30_000;
/** 20 checks, 30 seconds apart: Shopee asks to wait up to 5 minutes for the tracking number. */
export const MAX_LABEL_WAIT_CHECKS = 20;

export type LabelWait = { kind: "retry"; delayInMs: number } | { kind: "slow" };

/** What the window does after the marketplace answered "still preparing" `checks` times. */
export function nextLabelWait(checks: number): LabelWait {
  if (!Number.isFinite(checks) || checks >= MAX_LABEL_WAIT_CHECKS) {
    return { kind: "slow" };
  }
  return { kind: "retry", delayInMs: LABEL_WAIT_INTERVAL_IN_MS };
}

/** The marketplace as the subject of a sentence, with its article. */
export const LABEL_MARKETPLACE_SUBJECTS: Record<LabelMarketplace, string> = {
  shopee: "A Shopee",
  mercado_livre: "O Mercado Livre",
  tiktok_shop: "O TikTok Shop",
};
