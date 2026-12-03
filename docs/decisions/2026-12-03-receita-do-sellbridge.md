# 2026-12-03: Receita do SellBridge na mesma tela da conferência dos 4%

**Decidido:** a tela "Conferência da taxa" vira "Receita do SellBridge", com duas abas.

- **Receita e assinantes:**
  - quanto entrou no período (os 4% recebidos e os planos pagos);
  - os novos assinantes;
  - a lista de quem assina (plano, desde quando e se está em dia);
  - os revendedores sem plano com 15 ou mais das 20 vendas grátis.
- **Taxa de 4%:** a conferência que já existia.

Os pagamentos dos planos ficam guardados na tabela `plan_charges`. Uma tarefa de hora em hora os lê na conta do SellBridge no Asaas.

**Por quê:** o Guilherme pediu em 03/12/2026 (item 49 da reunião) para ver o dinheiro e a conversão da plataforma. A pergunta dele: "Não daria pra colocar na mesma aba faz sentido?". Ele aprovou o plano ("perfeito se n tiver mexendo em nenhum arquivo de outro chat pode concerta agr"), e o caminho foi ler o valor real no Asaas.

**Como funciona, pelo teste no sandbox de 03/12/2026:**

- O SellBridge não guardava as cobranças dos planos; só o Asaas tinha. Por isso a tarefa lê `GET /v3/payments` com a chave principal e guarda só as cobranças de quem tem conta de cobrança no SellBridge (`billing_accounts.customer_id`).
- Uma cobrança de cartão fica `CONFIRMED` sem `paymentDate` até o Asaas creditar. Por isso o filtro é pela data de criação (`dateCreated[ge]`), não pela de pagamento.
- A tarefa relê as cobranças criadas nos últimos 90 dias. Assim, um cartão confirmado depois ou uma devolução semanas depois corrigem o que já estava guardado.
- Pago é `CONFIRMED`, `RECEIVED` ou `RECEIVED_IN_CASH`, sem devolução pedida. É a mesma regra do resto da cobrança (`isPaidCharge`).
- O dia do pagamento é `paymentDate`, ou `confirmedDate` quando aquele falta.
- "Assina desde" é o dia do primeiro pagamento da conta (`first_paid_on`). Troca de plano não guarda histórico.

**Limites conhecidos:**

- Quem tem o benefício da Loja Pronta não é separado da lista "perto do limite".
- Uma devolução de mais de 90 dias depois do pagamento não é vista.
- A lista de assinantes mostra os 100 mais recentes, com o total no título.

**Descartado:**

- Estimar pelo preço do plano vezes os assinantes (caminho B): erra com desconto, troca de plano e atraso.
- Uma tela separada: o Guilherme quis tudo na mesma aba.
