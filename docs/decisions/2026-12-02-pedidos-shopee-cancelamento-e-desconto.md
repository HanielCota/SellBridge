# 2026-12-02: pedido da Shopee em cancelamento ou devolução, e o valor com desconto

A auditoria de produção de 01/12/2026 (itens 5 e 6) achou dois problemas nas vendas da Shopee. Guilherme aprovou o plano em 02/12/2026: "Pode começar".

## Cancelamento ou devolução em análise

- **Antes:** com o pedido em `IN_CANCEL` (comprador pediu para cancelar) ou `TO_RETURN` (pediu devolução), a leitura do pedido dava erro "temporário". O aviso era tentado de novo a cada 5 minutos por 24 horas e terminava em `webhook.event_abandoned`. Na reconexão da loja, esse erro derrubava a conferência das vendas guardadas, e as outras ficavam sem entrar.
- **Como fica:** a venda mantém a última situação confirmada, e o aviso é fechado com a nota "O marketplace está analisando o cancelamento ou a devolução: a venda fica como estava até ele decidir". Quando a Shopee decide, ela manda um aviso novo com a situação final. A busca periódica (`listOrders`) já agia assim.
- **Na reconexão:** uma venda guardada que falha por um motivo passageiro (Shopee fora do ar, limite de chamadas) fica guardada, e as outras são conferidas. No fim, o trabalho falha para a fila tentar de novo as que ficaram. Token recusado, ou três falhas seguidas (sinal de que a Shopee caiu), param a conferência na hora, para não gastar a cota da loja.

## Valor da venda com desconto

- **Antes:** o valor com desconto (combo, desconto do vendedor) vem do repasse da Shopee (`get_escrow_detail_batch`, campo `cost_of_goods_sold`, já usado antes desta mudança). Como a chamada é um POST, demora ou erro do lado da Shopee contava como resposta final. A leitura era engolida, o pedido ficava com a soma dos preços cheios, e essa soma apagava o valor certo já guardado.
- **Como fica:** a leitura do repasse é marcada como só leitura. Demora e erro passageiro são tentados de novo na hora e, se continuarem, a leitura do pedido falha para a fila repetir. Valor que a Shopee não confirmou (repasse recusado de vez, ou sem `cost_of_goods_sold`) vai marcado como estimativa, e estimativa nunca troca um valor já guardado. Venda nova sem valor confirmado fica com a soma dos preços até a próxima leitura confirmar (envio, entrega).
- **Sem migração:** a marca de estimativa só vive na leitura e não é guardada.

## Descartado

- Guardar "valor a confirmar" numa coluna nova e reler sozinho: pede migração e um trabalho a mais, para um caso que a próxima atualização da venda já corrige.
- Tratar `IN_CANCEL` e `TO_RETURN` como "cancelado": o vendedor ainda pode recusar o cancelamento, e a venda voltaria de cancelada para paga.

## Teste real (só dá para confirmar com venda de verdade)

- Se a Shopee manda um aviso novo quando decide um cancelamento (aceito ou recusado).
- Para qual situação o pedido vai no fim de uma devolução.
- Se o `cost_of_goods_sold` de um combo bate com o que o comprador pagou pelos itens, sem frete.
- Se o repasse já existe com o pedido "a enviar" ou só mais tarde.

A documentação da Shopee (open.shopee.com) não abriu para leitura automática em 02/12/2026. Por isso a mudança não usa nenhum campo novo da Shopee, só os que o código já lia.
