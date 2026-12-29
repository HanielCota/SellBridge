# 2026-12-26: O plano vale do vencimento até o fim da tolerância, sem buraco

**Decisão:** a mensalidade que vence sem pagamento mantém o plano até o fim dos 5 dias de tolerância, contados do vencimento, sem depender de o Asaas marcar a cobrança como vencida. Guilherme, 26/12/2026, no chat deste conserto: "aprovo o plano". O pedido, do mesmo dia: "toma cuidado. Olha direito isso aí pra não ter perigo."

## Como ficou

- **Entre o vencimento e o aviso de atraso, o plano continua.** Vence em 10/01: vale até 14/01 às 23h59 e cai em 15/01, o mesmo prazo de antes. Se o aviso do Asaas nunca chegar, cai no mesmo dia (`planHeldUntil`, em `packages/shared/src/domain/billing.ts`).
- **Cobrança em aberto depois do dia do vencimento já conta como atrasada**, mesmo que o Asaas ainda a mostre como pendente. A documentação dele não diz quanto tempo leva para marcar o atraso.
- **Vencimento nos dias 29, 30 e 31.** O Asaas cobra em 28/02 e volta para 31/03 (visto no ambiente de teste em 26/12/2026). O dia original sai das outras cobranças da mesma assinatura e só vale quando a última paga caiu no último dia do mês, então a diferença é de no máximo 3 dias.
- **Sem dia a mais:** o mês conta do vencimento, não do pagamento; assinatura cancelada, devolvida ou ainda sem o primeiro pagamento não tem tolerância; trocar de plano ou de forma de pagamento espera a mensalidade em aberto ser paga.

## Descartado

- **Ler o `nextDueDate` da assinatura.** Ele é o vencimento da próxima cobrança ainda não gerada, cerca de um mês depois da que está em aberto: daria um mês grátis.
- **Guardar a tolerância dentro do fim do período pago.** Esse campo também diz a data da próxima mensalidade e quanto do mês passa para uma assinatura nova: os dias de tolerância virariam dias pagos.
