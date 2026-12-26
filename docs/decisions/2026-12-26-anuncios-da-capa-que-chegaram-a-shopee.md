# 2026-12-26: Os anúncios antigos da capa que chegaram à Shopee são conferidos um a um

Completa a decisão de 23/12/2026 (`2026-12-23-anuncios-antigos-da-capa-encerrados.md`), que deixou de fora os que já tinham código ou criação começada na Shopee.

**Decidido por:** Guilherme, em 24/12/2026 ("Se eles são de antes da atualização de cancelamento, aí preciso que eles sejam cancelados. Se não, aí ele pode ser mantido.").

- **Quais são conferidos:** publicações da Shopee paradas na capa da IA, criadas antes do encerramento de 23/12/2026, com código ou criação começada na loja. As criadas depois não mudam.
- **Como:** uma tarefa que roda uma única vez pergunta à Shopee a situação de cada anúncio, sem mudar nada na loja.
- **A Shopee não tem mais o anúncio:** encerrado, como os de 23/12.
- **A Shopee bloqueou:** mostra o aviso de bloqueio da Shopee, e ninguém publica uma cópia do bloqueado.
- **Ainda vende e o fornecedor está desativado:** o SellBridge volta a cuidar dele, pausado, e zera o estoque na Shopee, para ninguém comprar o que não pode ser enviado.
- **Limite conhecido:** se a revendedora criou variações direto na Shopee num anúncio publicado sem elas, a Shopee recusa o estoque zero e o anúncio continua vendendo. A recusa aparece no registro (`shopee.change_unconfirmed`), e esses casos são resolvidos à parte.
- **Ainda vende e o fornecedor está ativo:** nada muda, e ele aparece no registro para o Guilherme decidir ("Tá, toma cuidado, né? Tipo, que tem uns que não são do Stock Shop.", 26/12/2026).
- **Está oculto ou em análise, ou foi achado sem o código de cada cor:** fica como está e aparece no registro.
- **A Shopee não respondeu ou a loja perdeu o acesso:** nada muda, e a tarefa tenta de novo, até três vezes.

**Por quê:** encerrar só no SellBridge um anúncio que ainda vende pararia o estoque e o preço dele, e publicar o produto de novo apagaria a ligação da venda com o fornecedor.

**Descartado:** encerrar todos sem perguntar à Shopee (o risco acima) e excluir os anúncios da loja (tiraria do ar o que ainda vende).
