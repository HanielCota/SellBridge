# 2026-12-27: Comprador da Shopee pediu para cancelar: avisar e travar

**Decidido:** enquanto a Shopee analisa o pedido de cancelamento do comprador (`IN_CANCEL`), o SellBridge avisa e trava o pacote que ainda está com o fornecedor.

- O fornecedor lê "Não poste ainda: o comprador pediu para cancelar" no pedido, na lista, no link e no sino. Nenhuma etiqueta imprime e a conferência não passa.
- O revendedor lê "O comprador pediu para cancelar" no topo do pedido e no sino, com o que fazer em cada caso: esperar para enviar ao fornecedor, esperar para pagar ou só acompanhar.
- O prazo de postagem não vira atraso, nem no relatório do fornecedor, e o lembrete de pagar o fornecedor para enquanto a Shopee decide.
- O encaminhamento automático espera a decisão e segue sozinho se a venda continuar valendo. O revendedor ainda pode encaminhar à mão: o pacote chega travado.
- Quando a venda continua valendo, o fornecedor lê "Pode postar: o pedido continua valendo" no sino, e os prazos dele ganham o tempo em que o pacote ficou parado. O prazo já estendido sai de um lugar só, `packages/database/src/repositories/shipment-timing.ts` (`effectiveDispatchDeadlineAt` e `supplierTimingColumns`); a análise em aberto é `orders.cancel_requested_at`.
- Uma leitura da Shopee feita antes do pedido de cancelamento não solta a trava, e uma feita antes da decisão não trava de novo. Venda que a Shopee já lista como cancelada nunca vira "Pode postar".
- Durante a análise, a venda sai de "encaminhar ao fornecedor" e de "pagar o fornecedor" na tela inicial e nas listas do revendedor. Quem vende do próprio estoque também lê "Pode postar" no sino quando a venda continua valendo.
- Quem já tinha postado ainda consegue marcar como enviado.
- O aviso e a trava somem sozinhos quando a Shopee recusa, o comprador desiste ou a venda é cancelada, pela notificação da Shopee ou pela conferência periódica dos pedidos. No cancelamento, vale o aviso que já existia ("Venda cancelada: não envie").

**Por quê:** ninguém no SellBridge ficava sabendo do pedido de cancelamento, e o fornecedor podia postar um produto de uma venda prestes a ser cancelada.

**Quem decidiu:** Guilherme, em 27/12/2026: "avisa e trava".

**Continua valendo** a decisão de 2026-12-02 (`2026-12-02-pedidos-shopee-cancelamento-e-desconto.md`): a venda mantém a última situação confirmada durante a análise. Ela segue como paga, e nenhuma regra de dinheiro muda.

**Descartado:**

- Só avisar, sem travar: o fornecedor que não abre o aviso imprimiria a etiqueta e postaria do mesmo jeito.
- Tratar o pedido como cancelado já na análise: o vendedor pode recusar, e a venda voltaria de cancelada para paga.
- Aceitar ou recusar o cancelamento pelo SellBridge: fica na Shopee.
