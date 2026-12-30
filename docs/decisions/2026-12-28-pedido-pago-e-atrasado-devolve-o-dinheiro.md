# 2026-12-28: Pedido pago e não enviado no prazo devolve o dinheiro

## Decisão

- 24 horas depois do prazo de postagem, o envio pago pelo SellBridge (Asaas) que continua com o fornecedor é cancelado e a devolução sai pelo caminho que já existia para envio cancelado.
- As 24 horas contam da data mais tarde entre duas: o prazo de antes (a data do canal ou as horas do fornecedor) e a data de postagem que a tela do fornecedor mostra, que inclui o horário de corte. O dia da tela vale inteiro. Continua o mínimo de 48 horas depois do pagamento. Com o horário de corte desligado, nada muda. Vale para a rotina, para o botão da equipe e para os pagamentos feitos pelo Mercado Pago.
- Antes de cancelar, o SellBridge lê a venda de novo no canal. Se ela saiu, nada é cancelado. Se a resposta não pode ser salva, a equipe confere.
- Enquanto a Shopee analisa o pedido de cancelamento do comprador, nada é devolvido: nem pela rotina, nem pelo botão, no Asaas e no Mercado Pago. No lugar do botão, a equipe vê o motivo da espera. Se a Shopee cancela, o dinheiro volta pelo caminho do envio cancelado. Se ela mantém a venda, o fornecedor recebe de volta o tempo parado e as 24 horas contam do novo prazo.
- A equipe confere antes, com um botão em Problemas e em Envios, quando a venda foi digitada à mão, o pedido foi dividido entre fornecedores, o canal não informa a situação, a loja ou a conta está desconectada, ou o prazo da devolução venceu há mais de 3 dias.
- O botão só registra a decisão. Quem fala com o Asaas é sempre a rotina de pagamentos, que lê a cobrança antes de pedir e reserva o pedido no banco (`refund_asked_at`).
- A devolução só aparece como feita quando o Asaas confirma.

## Por quê

O Asaas não tem chave contra repetição, então dois caminhos pedindo a mesma devolução poderiam devolver duas vezes. Com um executor só e a leitura antes de cada pedido, sistema e equipe podem agir ao mesmo tempo. O limite de 3 dias evita que pedidos antigos sejam devolvidos de uma vez quando a regra entra no ar.

## Quem decidiu

Guilherme, em 27/12/2026: "n tem como ter os 2 pq ai se n devolver sozinho ou por algum outro motivo alguem vai la e devolve no botao e tomando cuidado pra n devolver duas vezes"; sobre a venda digitada à mão, "Sim, confere"; sobre o plano, "Pode fazer". Em 28/12/2026, sobre contar da data da tela: "Passa tudo".

Esconder o botão durante a análise da Shopee é o padrão adotado no desenvolvimento, não uma decisão do Guilherme: perguntado em 28/12/2026, ele respondeu "n sei". Pode mudar quando ele quiser.

## Descartado

- Devolver sem reler a venda: o aviso do canal pode atrasar, e o fornecedor ficaria sem o produto e sem o dinheiro.
- O botão chamar o Asaas direto: abriria um segundo caminho para a mesma devolução.
- Contar só o prazo de antes, sem o horário de corte (decisão de 21/11/2026): um pedido pago na sexta às 16h era cancelado antes do dia que a tela pedia. Contar só a data do corte também não serve: ela pode vir antes das horas do fornecedor e devolver mais cedo.
