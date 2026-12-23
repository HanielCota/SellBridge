# 2026-12-23: Uma venda do canal é um pedido só, mesmo digitada à mão

**Decidido por:** Guilherme, em 23/12/2026: "essa isso aí de duas vezes digitar da mão, isso aí eu quero urgência nisso aí. Eu quero subir o quanto antes".

- **O número do pedido vale para o canal inteiro do revendedor.** Uma venda digitada à mão é recusada quando qualquer loja dele no mesmo canal, conectada ou desconectada, já tem aquele número. Nada é gravado: nem pedido, nem envio, nem reserva de estoque, nem e-mail ao fornecedor.
- **O número é comparado sem espaços nas pontas, sem o "#" do começo e sem diferenciar maiúsculas de minúsculas**, porque é assim que as pessoas digitam.
- **A tela diz que a venda já está em Pedidos e abre o pedido que existe.** O aviso fica ao lado do campo do número.
- **As duas gravações da mesma venda esperam uma pela outra** (trava do banco por revendedor, canal e número). O índice único cobre uma loja só, e a venda digitada fica numa loja interna separada.

**Por quê:** em 22/12/2026 a mesma venda entrou pela loja e, 24 minutos depois, à mão. O fornecedor recebeu dois envios e dois e-mails, e o estoque foi reservado duas vezes.

**Ainda não coberto:** o caminho inverso, a venda digitada primeiro e a da loja chegando depois. Vai ter decisão própria.

**Descartado:** bloquear a venda manual para quem tem a loja conectada (o revendedor ainda precisa dela quando a loja para de sincronizar) e um índice único por canal no banco (o par repetido que já existe impediria criá-lo).
