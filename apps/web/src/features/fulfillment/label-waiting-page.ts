import { escapeHtml } from "./print-shipment";
import { labelTabPage } from "./pickup-page";

/** Form field counting the requests this tab already sent for the label. */
export const LABEL_ATTEMPT_FIELD = "tentativa";
export const LABEL_RETRY_INTERVAL_IN_SECONDS = 30;
/** 20 tries, 30 seconds apart: Shopee asks to wait up to 5 minutes for the tracking number. */
export const MAX_LABEL_ATTEMPTS = 20;

/** The tries already made, from the form the tab sent; a first request counts as 1. */
export function labelAttemptOf(form: URLSearchParams): number {
  const attempt = Number.parseInt(form.get(LABEL_ATTEMPT_FIELD) ?? "1", 10);
  if (!Number.isFinite(attempt) || attempt < 1) {
    return 1;
  }
  return Math.min(attempt, MAX_LABEL_ATTEMPTS);
}

function resentFields(form: URLSearchParams, nextAttempt: number): string {
  const kept = [...form.entries()].filter(([name]) => name !== LABEL_ATTEMPT_FIELD);
  return [...kept, [LABEL_ATTEMPT_FIELD, String(nextAttempt)]]
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name ?? "")}" value="${escapeHtml(value ?? "")}">`,
    )
    .join("");
}

const RETRY_SCRIPT = `(function(){var form=document.querySelector("form");var button=form.querySelector("button");var seconds=document.querySelector("[data-seconds]");var left=${LABEL_RETRY_INTERVAL_IN_SECONDS};function send(){if(button.disabled){return;}button.disabled=true;button.textContent="Tentando…";form.submit();}form.addEventListener("submit",function(event){event.preventDefault();send();});var timer=setInterval(function(){left-=1;if(left<=0){clearInterval(timer);send();return;}seconds.textContent=String(left);},1000);})();`;

export interface LabelWaiting {
  /** The fields of the label request, sent again as they were. */
  readonly form: URLSearchParams;
  /** Where the label request was posted. */
  readonly action: string;
}

/**
 * The marketplace is still preparing the label: the tab asks again by itself every 30 seconds
 * and opens the label when it is ready, up to 10 minutes; then it says what to do instead.
 */
export function labelWaitingPage({ form, action }: LabelWaiting): string {
  const attempt = labelAttemptOf(form);
  if (attempt >= MAX_LABEL_ATTEMPTS) {
    return labelTabPage(
      "Etiqueta ainda não liberada",
      `<h1>A Shopee ainda não liberou a etiqueta</h1>
<p>Esta aba tentou por 10 minutos. Feche a aba e peça a etiqueta de novo pelo botão do pedido daqui a meia hora.</p>
<p class="note">Se ela não sair até amanhã, fale com o suporte do SellBridge: a gente vê com a Shopee o que falta.</p>`,
    );
  }
  return labelTabPage(
    "Preparando a etiqueta",
    `<h1>A Shopee ainda está preparando a etiqueta</h1>
<p>Esta aba tenta de novo sozinha e abre a etiqueta assim que ela ficar pronta. Pode deixar a aba aberta.</p>
<p class="note">Próxima tentativa em <span data-seconds>${LABEL_RETRY_INTERVAL_IN_SECONDS}</span> segundos.</p>
<form method="post" action="${escapeHtml(action)}">${resentFields(form, attempt + 1)}<button type="submit">Tentar agora</button></form>
<p class="note">A Shopee costuma liberar em poucos minutos. Se passar de 10 minutos, esta aba avisa o que fazer.</p>`,
    RETRY_SCRIPT,
  );
}
