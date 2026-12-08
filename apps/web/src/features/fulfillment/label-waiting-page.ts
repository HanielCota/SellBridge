import { escapeHtml } from "./print-shipment";
import { labelTabPage } from "./pickup-page";
import { LABEL_ATTEMPT_FIELD, LABEL_RENEW_FIELD } from "./label-request-fields";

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

const REPLACED_FIELDS: ReadonlySet<string> = new Set([LABEL_ATTEMPT_FIELD, LABEL_RENEW_FIELD]);

/** The request's fields for the next try; a renewal is never repeated by the automatic checks. */
function resentFields(form: URLSearchParams, nextAttempt: number, renew: boolean): string {
  const kept = [...form.entries()].filter(([name]) => !REPLACED_FIELDS.has(name));
  const added = [[LABEL_ATTEMPT_FIELD, String(nextAttempt)]];
  if (renew) {
    added.push([LABEL_RENEW_FIELD, "1"]);
  }
  return [...kept, ...added]
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name ?? "")}" value="${escapeHtml(value ?? "")}">`,
    )
    .join("");
}

const WAITING_STYLE = `
main{min-height:calc(100dvh - 48px);align-content:center}
.card{background:var(--box);border:1px solid var(--line);border-radius:16px;padding:28px 20px;display:grid;gap:20px}
.head{display:grid;gap:8px;justify-items:center;text-align:center}
.icon{position:relative;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;background:light-dark(#e3f3ea,#11301f);color:var(--action);margin-bottom:4px}
.icon.slow{background:light-dark(#fbefd9,#3a2b0e);color:light-dark(#8a5300,#f3c06a)}
.icon svg{width:30px;height:30px}
.ring{position:absolute;inset:-5px;border-radius:50%;border:3px solid transparent;border-top-color:var(--action);animation:spin 1.1s linear infinite}
.steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.steps li{display:grid;grid-template-columns:28px 1fr;gap:12px;align-items:center}
.dot{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;border:2px solid var(--line);color:var(--muted);font-size:14px;font-weight:700}
.dot svg{width:16px;height:16px}
.done .dot{background:var(--action);border-color:var(--action);color:var(--on-action)}
.now .dot{border-color:var(--action)}
.now .dot::after{content:"";width:10px;height:10px;border-radius:50%;background:var(--action);animation:pulse 1.2s ease-in-out infinite}
.later{color:var(--muted)}
.step-title{font-weight:600}
.step-note{display:block;color:var(--muted);font-size:14px;font-weight:400}
.wait{display:grid;gap:8px}
.bar{height:6px;border-radius:99px;background:var(--line);overflow:hidden}
.bar span{display:block;height:100%;background:var(--action);transform-origin:left;animation:drain ${LABEL_RETRY_INTERVAL_IN_SECONDS}s linear forwards}
.center{text-align:center}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes pulse{50%{opacity:.3}}
@keyframes drain{to{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){.ring,.now .dot::after,.bar span{animation:none}}
`;

const SVG_ATTRIBUTES = `viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
const PACKAGE_ICON = `<svg ${SVG_ATTRIBUTES} stroke-width="2"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`;
const CHECK_ICON = `<svg ${SVG_ATTRIBUTES} stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>`;
const CLOCK_ICON = `<svg ${SVG_ATTRIBUTES} stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>`;

const RETRY_SCRIPT = `(function(){var form=document.querySelector("form");var button=form.querySelector("button");var seconds=document.querySelector("[data-seconds]");var left=${LABEL_RETRY_INTERVAL_IN_SECONDS};function send(){if(button.disabled){return;}button.disabled=true;button.textContent="Conferindo…";form.submit();}form.addEventListener("submit",function(event){event.preventDefault();send();});var timer=setInterval(function(){left-=1;if(left<=0){clearInterval(timer);send();return;}seconds.textContent=String(left);},1000);})();`;

const SUBMIT_ONCE = `document.querySelector("form").addEventListener("submit",function(event){var button=event.target.querySelector("button");if(button.disabled){event.preventDefault();return;}button.disabled=true;button.textContent="Pedindo a etiqueta…";});`;

export interface LabelWaiting {
  /** The fields of the label request, sent again as they were. */
  readonly form: URLSearchParams;
  /** Where the label request was posted. */
  readonly action: string;
}

function retryForm(
  waiting: LabelWaiting,
  next: { attempt: number; renew: boolean },
  label: string,
): string {
  return `<form method="post" action="${escapeHtml(waiting.action)}">${resentFields(waiting.form, next.attempt, next.renew)}<button type="submit">${label}</button></form>`;
}

/** After the last try: the tab stops asking, says it may take longer and what to do. */
function slowLabelPage(waiting: LabelWaiting): string {
  return labelTabPage(
    "Etiqueta demorando",
    `<div class="card">
<div class="head"><span class="icon slow">${CLOCK_ICON}</span>
<h1>A Shopee está demorando mais que o normal</h1>
<p>Conferimos por 10 minutos e a etiqueta ainda não saiu. O suporte do SellBridge já foi avisado.</p></div>
<ol class="steps">
<li><span class="dot">1</span><span>Toque em Pedir a etiqueta de novo: a Shopee começa uma etiqueta nova, e esta aba volta a conferir sozinha.</span></li>
<li><span class="dot">2</span><span>Se ainda assim não sair, imprima a etiqueta pela Central do Vendedor da Shopee, no pedido.</span></li>
</ol>
${retryForm(waiting, { attempt: 1, renew: true }, "Pedir a etiqueta de novo")}
</div>`,
    SUBMIT_ONCE,
    WAITING_STYLE,
  );
}

/**
 * The marketplace is still preparing the label: the tab asks again by itself every 30 seconds
 * and opens the label when it is ready, up to 10 minutes; then it says what to do instead.
 */
export function labelWaitingPage(waiting: LabelWaiting): string {
  const attempt = labelAttemptOf(waiting.form);
  if (attempt >= MAX_LABEL_ATTEMPTS) {
    return slowLabelPage(waiting);
  }
  return labelTabPage(
    "Preparando a etiqueta",
    `<div class="card">
<div class="head"><span class="icon"><span class="ring"></span>${PACKAGE_ICON}</span>
<h1>Sua etiqueta está quase pronta</h1>
<p>A Shopee está terminando de montar a etiqueta deste pedido. Ela abre nesta aba sozinha: não precisa clicar em nada.</p></div>
<ol class="steps">
<li class="done"><span class="dot">${CHECK_ICON}</span><span class="step-title">Etiqueta pedida à Shopee</span></li>
<li class="now"><span class="dot"></span><span class="step-title">Shopee montando a etiqueta<span class="step-note">Costuma levar poucos minutos</span></span></li>
<li class="later"><span class="dot"></span><span class="step-title">Etiqueta abre aqui para imprimir</span></li>
</ol>
<div class="wait"><div class="bar"><span></span></div><p class="note center">Conferindo de novo em <span data-seconds>${LABEL_RETRY_INTERVAL_IN_SECONDS}</span> segundos</p></div>
${retryForm(waiting, { attempt: attempt + 1, renew: false }, "Conferir agora")}
<p class="note center">Pode deixar esta aba aberta e continuar usando o SellBridge em outra.</p>
</div>`,
    RETRY_SCRIPT,
    WAITING_STYLE,
  );
}
