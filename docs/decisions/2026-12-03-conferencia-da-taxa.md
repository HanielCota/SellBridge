# 2026-12-03: Conferência da taxa de 4% com o Asaas

**Decidido:** uma tarefa de hora em hora lê todos os repasses que a carteira do SellBridge recebeu no Asaas (`GET /v3/payments/splits/received`, com a chave principal) e liga cada um à parcela paga pelo código da cobrança. O resultado de cada parcela fica guardado (`platform_fee_checks`). A página "Conferência da taxa", só para administradores, mostra os totais do mês por fornecedor e cada parcela. Quando a taxa não chega inteira (não chegou, chegou menos, a cobrança foi recebida em dinheiro, o repasse foi cancelado, travado ou devolvido só no Asaas), a parcela vai uma vez para a página Problemas.

**Por quê:** o Guilherme pediu em 03/12/2026: "Tem como a gente cruzar os dados?? quanto entrou quanto veio de cada venda cada fornecedor e identificar essas coisas?". O motivo foi a auditoria de segurança, que mostrou que o fornecedor pode confirmar uma cobrança como recebida em dinheiro e isso cancela os 4%. O caminho foi escolhido pelo Guilherme ("Vamos de A").

**Como funciona, pelo teste no sandbox de 03/12/2026:**

- O filtro `paymentId` da lista de repasses não trouxe nada.
- A cobrança recebida em dinheiro vem sem data de confirmação. Por isso a tarefa lê a lista inteira, sem filtro, até 100 páginas de 100 repasses.
- Se a lista passar desse limite, a tarefa avisa em Problemas e não chama nenhuma parcela de "não chegou" naquela rodada.
- Recebida em dinheiro: o repasse fica `CANCELLED`, com o motivo `PAYMENT_RECEIVED_IN_CASH`.
- Devolução: o repasse fica `CANCELLED`, com o motivo `PAYMENT_REFUNDED`.
- Cartão pago: o repasse fica `AWAITING_CREDIT` até o Asaas creditar.

**Conta própria do fornecedor:** desde o PR #476, uma cobrança da conta própria recebida em dinheiro, ou paga com os 4% cancelados ou recusados, não é aceita como paga. A parcela fica sem pagamento e vai para Problemas como "O Asaas recusou uma cobrança já paga". Por isso, "recebida em dinheiro" só aparece nesta conferência para as subcontas do SellBridge, onde o dinheiro em espécie ainda é aceito.

**Descartado:**

- Consultar o Asaas só quando alguém abre a tela (caminho B): mais lento, e a página Problemas só seria avisada se alguém abrisse a conferência.
- Conferir parcela por parcela com a chave de cada fornecedor: uma chamada por parcela, e a cobrança mostra o que o fornecedor vê, não o que chegou ao SellBridge.
- Repasse que chegou sem venda conhecida no SellBridge: fica para depois.
