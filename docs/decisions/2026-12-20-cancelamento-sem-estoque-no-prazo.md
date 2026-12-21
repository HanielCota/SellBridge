# 2026-12-20: Envio sem estoque é cancelado no fim do prazo de postagem

**Decidido por:** Guilherme, em 20/12/2026 ("pode fazer"), depois de comparar com o que os marketplaces fazem.

**Substitui** o momento decidido em 17/12/2026, quando o envio sem estoque era cancelado junto com a devolução por atraso (24 horas depois do prazo de postagem).

- Um envio pago que continua com a marca "Sem estoque" (ou com item que o estoque nunca cobriu) é cancelado assim que o prazo de postagem acaba, sem o dia a mais. Continua valendo o mínimo de 48 horas depois de a revendedora pagar o fornecedor.
- O prazo de postagem é o mesmo que a devolução por atraso usa: a data do marketplace (o dia inteiro conta) ou, sem ela, o tempo de envio do fornecedor desde o encaminhamento.
- O topo do pedido da revendedora mostra essa mesma data como o dia do cancelamento.
- O atraso comum (o fornecedor tem o item) não muda: a devolução continua 24 horas depois do prazo.
- Regra em `outOfStockCancelAt` (`packages/shared/src/domain/shipment-payments.ts`) e na varredura de `out-of-stock-cancellation.ts`.

**Por quê:** passado o prazo de postagem, o Mercado Livre e a Shopee já contam a venda como atrasada. Esperar mais um dia sem o item só deixa o comprador mais tempo sem resposta e sem o dinheiro, e a loja fica com o atraso e o cancelamento.

**Descartado:** manter as 24 horas a mais também no sem estoque (decisão de 17/12).
