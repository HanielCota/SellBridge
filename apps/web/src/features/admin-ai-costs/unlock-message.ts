import type { AiCostsUnlockAnswer } from "./ai-costs-unlock.server";

const SECONDS_PER_MINUTE = 60;

/** What to say next to the password field after a try; null when the tab opened. */
export function unlockMessage(answer: AiCostsUnlockAnswer): string | null {
  if (answer.status === "unlocked") {
    return null;
  }
  if (answer.status === "wrong_password") {
    return "Senha incorreta. Confira letras e números e tente de novo.";
  }
  if (answer.status === "not_configured") {
    return "A senha desta aba ainda não foi configurada. Peça ao responsável pelo site.";
  }
  const minutes = Math.max(1, Math.ceil(answer.retryAfterSeconds / SECONDS_PER_MINUTE));
  const unit = minutes === 1 ? "minuto" : "minutos";
  return `Muitas tentativas seguidas. Tente de novo em ${minutes} ${unit}.`;
}
