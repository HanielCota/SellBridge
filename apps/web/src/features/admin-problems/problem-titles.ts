import { isMoneyProblem } from "@sellbridge/shared/problem-areas";

/*
 * The problem list reads like the team talks: one plain sentence per recorded event. Events not
 * listed fall back to the logged message, which is already written for people where it matters.
 */
const EVENT_TITLES: Readonly<Record<string, string>> = {
  "asaas.refund_refused": "O Asaas recusou uma devolução ao revendedor",
  "asaas.held_payment_needs_decision": "Pagamento guardado esperando uma decisão",
  "asaas.duplicate_payment": "Pagamento em dobro no Asaas",
  "asaas.paid_charge_refused": "O Asaas recusou uma cobrança já paga",
  "asaas.protection_failed": "O pagamento não foi guardado no Asaas",
  "asaas.escrow_ended_unexpectedly": "Um pagamento guardado foi liberado sem ninguém pedir",
  "asaas.account_key_missing": "Conta do Asaas de um cliente sem chave",
  "asaas.account_key_refused": "O Asaas recusou a chave da conta de um cliente",
  "asaas.payment_fee_mismatch": "A taxa de 4% não chegou inteira ao SellBridge",
  "asaas.payment_fee_check_incomplete": "A conferência dos 4% não leu todos os repasses",
  "mercado_pago.refund_refused": "O Mercado Pago recusou uma devolução",
  "mercado_pago.refund_held": "Devolução parada no Mercado Pago",
  "mercado_pago.duplicate_payment": "Pagamento em dobro no Mercado Pago",
  "mercado_pago.webhook_failed": "Aviso do Mercado Pago não foi processado",
  "billing.difference_in_dispute": "Diferença de plano contestada pelo cliente",
  "billing.invoice_settings_failed": "A nota fiscal da assinatura não foi configurada",
  "order.failed": "Um pedido não foi encaminhado ao fornecedor",
  "order.save_failed": "Um pedido do marketplace não foi salvo",
  "order.check_sale_refused": "A conferência de uma venda foi recusada",
  "store.order_catch_up_stuck": "A busca de pedidos de uma loja travou",
  "store.order_catch_up_stopped": "A busca de pedidos de uma loja parou",
  "store.token_save_failed": "A conexão de uma loja não foi salva",
  "store.order_check_without_access": "Loja sem permissão para ler pedidos",
  "listing.enqueue_failed": "Um anúncio não entrou na fila de publicação",
  "listing_ai.provider_out_of_credit": "A IA dos anúncios ficou sem crédito",
  "listing_ai.provider_key_refused": "A chave da IA dos anúncios foi recusada",
  "listing.persist_after_publish_failed": "Anúncio publicado, mas não salvo no SellBridge",
  "erp.stock_connection_lost": "A ligação com o estoque do Bling caiu",
  "erp.stock_check_failed": "O estoque do Bling não atualizou",
  "erp.stock_below_reserved": "Estoque do Bling abaixo do que já foi vendido",
  "erp.token_refresh_job_failed": "A conexão com o Bling não foi renovada",
  "email.send_failed": "Um e-mail não foi enviado",
  "email.send_unreachable": "O serviço de e-mail não respondeu",
  "email.daily_cap_reached": "O limite diário de e-mails acabou",
  "notification.delivery_gave_up": "Um aviso desistiu de ser entregue",
  "webhook.rejected_by_marketplace_answer": "O marketplace recusou uma resposta do SellBridge",
  "webhook.shopee_rejections": "A Shopee recusou avisos do SellBridge",
  "supplier_panel.batch_label_failed": "Etiquetas em lote do fornecedor falharam",
  "supplier_panel.batch_accept_failed": "O aceite em lote do fornecedor falhou",
  "account.delete_failed": "Uma conta não foi excluída",
  "admin.report_export_failed": "Um relatório não foi baixado",
  "uploads.disk_almost_full": "O espaço para fotos está quase cheio",
  "health.database_unreachable": "O banco de dados não respondeu",
  "web.server_function_error": "Uma ação do site falhou para o cliente",
  "server_fn.unexpected_error": "Erro inesperado numa ação do site",
  "web.browser_error_burst": "Muitos erros na tela de um cliente",
  "process.uncaught_exception": "O sistema parou por um erro sem tratamento",
  "process.unhandled_rejection": "Um erro sem tratamento no sistema",
  "worker.error": "Uma tarefa automática falhou",
};

/** The plain sentence for a problem; the logged message when the event has none. */
export function problemTitle(problem: { event: string; message: string }): string {
  return EVENT_TITLES[problem.event] ?? problem.message;
}

/** Whether the event has its own sentence, so the area tag "Outro" adds nothing. */
export function isKnownProblemEvent(event: string): boolean {
  return Object.hasOwn(EVENT_TITLES, event);
}

/**
 * Money first, then the most recent: what costs someone money waits the least. The order of
 * equal rows stays as the server sent it (newest first).
 */
export function sortProblemsForTriage<TProblem extends { event: string }>(
  problems: readonly TProblem[],
): TProblem[] {
  return problems.toSorted(
    (left, right) => Number(isMoneyProblem(right.event)) - Number(isMoneyProblem(left.event)),
  );
}

/** The text the team pastes to the developer: enough to find the problem in the logs. */
export function problemReportText(problem: {
  id: string;
  event: string;
  service: string;
  message: string;
  occurrences: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}): string {
  return [
    `Problema ${problem.id}`,
    `Evento: ${problem.event} (${problem.service})`,
    `Mensagem: ${problem.message}`,
    `Vezes: ${problem.occurrences}`,
    `Primeira: ${problem.firstSeenAt.toISOString()}`,
    `Última: ${problem.lastSeenAt.toISOString()}`,
  ].join("\n");
}
