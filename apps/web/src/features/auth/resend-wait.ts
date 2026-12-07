/** How long "send again" waits after a link went out: the server allows a few per minute. */
export const RESEND_WAIT_IN_MS = 60_000;

const MILLISECONDS_PER_SECOND = 1_000;

/** Whole seconds left until `waitUntilInMs`, never below zero. */
export function secondsUntil(waitUntilInMs: number, nowInMs: number): number {
  const left = Math.ceil((waitUntilInMs - nowInMs) / MILLISECONDS_PER_SECOND);
  if (!Number.isFinite(left) || left < 0) {
    return 0;
  }
  return left;
}

/** The "send again" button's words: what it does now, or how long until it can. */
export function resendButtonLabel(state: {
  readonly isSending: boolean;
  readonly secondsLeft: number;
  readonly idleLabel: string;
}): string {
  if (state.isSending) {
    return "Enviando…";
  }
  if (state.secondsLeft > 0) {
    return `Reenviar em ${state.secondsLeft} s`;
  }
  return state.idleLabel;
}
