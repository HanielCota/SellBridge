import { isMoneyProblem } from "@sellbridge/shared/problem-areas";

/*
 * The problem list reads like the team talks: one plain sentence per recorded event. Events not
 * listed fall back to the logged message, which is already written for people where it matters.
 */
const EVENT_TITLES: Readonly<Record<string, string>> = {
  "asaas.refund_refused": "O Asaas recusou uma devolução ao revendedor",
  "asaas.held_payment_needs_decision": "Pagamento guardado esperando uma decisão",
  "asaas.held_payment_refund_awaiting_authorization":
    "Devolução esperando autorização no painel do Asaas",
  "asaas.late_parcel_needs_team": "Pedido pago que o fornecedor não enviou",
  "asaas.late_parcel_shipped_after_refund": "O pedido saiu depois que o dinheiro voltou",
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
  "billing.creation_stuck": 'A assinatura de um revendedor ficou presa em "criando"',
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
  "listing_ai.provider_not_configured": "A IA dos anúncios está sem chave no robô",
  "listing_ai.listings_held_without_credit": "IA sem crédito: anúncios parados",
  "listing_ai.cover_check_unavailable":
    "A IA que confere as capas falhou: sem ela, nenhuma capa nova é aceita",
  "listing_ai.cover_gave_up": "Um anúncio parou porque a IA não fez a foto da capa",
  "listing.persist_after_publish_failed": "Anúncio publicado, mas não salvo no SellBridge",
  "listing.shopee_group_failed": "Um anúncio com variações não foi publicado na Shopee",
  "listing.publication_stalled": "Uma publicação ficou presa em Publicando",
  "shopee.unexpected_response": "A Shopee respondeu num formato que o SellBridge não lê",
  "mercado_livre.unexpected_response":
    "O Mercado Livre respondeu num formato que o SellBridge não lê",
  "tiktok_shop.unexpected_response": "O TikTok Shop respondeu num formato que o SellBridge não lê",
  "mercado_livre.fee_quote_failed": "O Mercado Livre não informou a tarifa de um anúncio",
  "mercado_livre.refused":
    "O Mercado Livre recusou uma consulta (tarifa de anúncio ou reclamações)",
  "supplier_panel.mercado_livre_lookup_failed":
    "O fornecedor abriu o cadastro sem a ficha do Mercado Livre",
  "shipment.tracking_failed": "O rastreio de um pacote do Mercado Livre não foi lido",
  "claim.sweep_claim_failed": "Uma reclamação do Mercado Livre não foi lida",
  "claim.sweep_store_failed": "As reclamações de uma loja do Mercado Livre não foram lidas",
  "claim.sweep_store_skipped": "Uma loja do Mercado Livre ficou de fora da leitura de reclamações",
  "web.label_refused": "Uma etiqueta do marketplace não foi gerada",
  "supplier_panel.label_refused": "Uma etiqueta da impressão em lote não foi gerada",
  "web.label_slow": "Uma etiqueta não saiu depois de 10 minutos esperando o marketplace",
  "partner_accounts.cpf_notice_failed":
    "Conta ligada pelo CPF, mas o e-mail de aviso ao dono antigo não saiu",
  "partner_accounts.discard_failed":
    "Cadastro de uma aluna da Loja Pronta parou no meio e deixou um usuário para apagar",
  "partner_accounts.holder_cpf_in_use":
    "O CPF da compra já é titular de outra conta: a aluna preenche Seus dados sozinha",
  "partner_accounts.support_without_ticket":
    "Uma aluna da Loja Pronta foi para o suporte, mas o chamado não foi aberto",
  "partner_shopee.connect_failed":
    "A ligação da loja Shopee de uma aluna da Loja Pronta não deu certo",
  "partner_shopee.connect_error": "A loja Shopee de uma aluna da Loja Pronta não foi salva",
  "partner_webhooks.bookkeeping_failed": "Um aviso para a Loja Pronta não foi marcado como enviado",
  "partner_webhooks.attempt_failed": "Um aviso do SellBridge não chegou ao parceiro",
  "store_setup.automatic_attributes_failed":
    "A IA não preencheu as características Shopee na montagem automática de uma loja",
  "store_setup.automatic_questions_failed":
    "As perguntas da Shopee de um produto não foram lidas na montagem automática",
  "store_setup.progress_failed":
    "O andamento de uma montagem automática de loja não foi atualizado",
  "partner_demo.refused_in_production":
    "A Shopee de demonstração foi ligada em produção e foi barrada",
  "erp.invoice_needs_attention": "A nota de um pacote parou no Bling do fornecedor",
  "erp.token_refresh_failed": "O Bling de um fornecedor desconectou",
  "reseller_invoice.issue_stopped": "A nota de venda parou no Bling do revendedor",
  "shopee.invoice_not_taken": "A Shopee não recebeu a nota de um pedido",
  "billing.asaas_failed": "O Asaas recusou a assinatura de um revendedor",
  "billing.cancellation_not_stored":
    "Um revendedor cancelou o plano no Asaas, mas o SellBridge não registrou",
  "asaas.plan_charges_incomplete": "A leitura dos planos pagos parou no meio",
  "mercado_pago.payment_refused": "Pagamento do Mercado Pago recusado na conferência",
  "mercado_pago.payment_mismatch": "Pagamento do Mercado Pago não bate com a parcela",
  "asaas.notice_unauthorized": "Avisos do Asaas recusados pela chave",
  "billing.notice_unauthorized": "Avisos de plano do Asaas recusados pela chave",
  "mercado_pago.webhook_rejected": "Avisos do Mercado Pago recusados pela assinatura",
  "erp.stock_connection_lost": "A ligação com o estoque do Bling caiu",
  "erp.stock_check_failed": "O estoque do Bling não atualizou",
  "erp.stock_below_reserved": "Estoque do Bling abaixo do que já foi vendido",
  "erp.token_refresh_job_failed": "A conexão com o Bling não foi renovada",
  "email.send_failed": "Um e-mail não foi enviado",
  "email.send_unreachable": "O serviço de e-mail não respondeu",
  "email.daily_cap_reached": "O limite diário de e-mails do site acabou",
  "email.recipient_daily_cap_reached": "Um cliente parou de receber e-mails hoje",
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
  "listing_ai.text_gave_up": "Um anúncio parou porque a IA não escreveu o título ou a descrição",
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
