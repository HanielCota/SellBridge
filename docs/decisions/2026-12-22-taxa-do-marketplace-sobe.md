# 2026-12-22: Taxa do marketplace que sobe pausa o anúncio que dá prejuízo

**Decidido por:** Guilherme, em 22/12/2026 ("me falaram que é bacana uma verificada por mês em alguma data especifica ai ajusta tudo entende?" e "faz como eu falei os que n da pra conferir ';e como so com venda?").

**Completa** a decisão de 19/12/2026: anúncio que passa a dar prejuízo pausa sozinho e o revendedor é avisado no sino e por e-mail. Aquela tratava do custo do fornecedor; esta trata da taxa do marketplace.

- **Mercado Livre:** todo dia 1º, às 4h de Brasília, o sistema relê a comissão e o frete com a conta de cada loja e confere todos os anúncios no ar. Nos dias 2 e 3 ele pergunta só as taxas que ficaram sem resposta. A categoria que define a comissão é lida do próprio anúncio, porque o produto pode não ter categoria (Guilherme, 23/12/2026: 22 dos 23 anúncios no ar ficariam de fora).
- **Sem resposta, sem pausa:** se o Mercado Livre não responder, o anúncio continua no ar. Nenhum anúncio é pausado por estimativa.
- **Shopee:** ela não informa a taxa de hoje. A conferência é a cada venda, com a taxa cobrada de verdade. Só vale a venda de um produto só, sem cupom, pelo preço atual do anúncio. A comissão de afiliados fica de fora, porque é escolha de quem vende.
- **TikTok Shop:** a taxa não vem na venda, só no repasse. Por enquanto ele é conferido todo dia 1º pela tabela de taxas do código. A Shopee fica fora do dia 1º (Guilherme, 23/12/2026).
- **Tabela da Shopee desatualizada:** se uma venda dá prejuízo e a tabela dizia que o preço pagava, a equipe recebe um aviso em Problemas.
- **Subiu e ainda dá lucro** (Guilherme, 23/12/2026: "Se subir e ainda der lucro, ele mantém. E avisa"): o anúncio continua no ar e o revendedor recebe um aviso só por aumento, no sino. No Mercado Livre, a taxa do dia 1º é comparada com a do mês anterior, guardada na própria tabela de leituras. Na Shopee, a taxa cobrada na venda é comparada com a tabela do código; enquanto a tabela não for corrigida, o aviso não se repete. Diferença de até R$ 0,50 por venda não conta.
- **O preço nunca muda sozinho:** quem escolhe o preço novo é o revendedor. Com o preço ajustado, o anúncio volta a vender.
- Código em `marketplace-fee-check.ts` e `sale-loss-check.ts` (`apps/worker/src/processors`).

**Por quê:** a Shopee não avisa quando a taxa muda, e o sistema não recebe esse aviso do Mercado Livre. A conferência mensal é simples e faz poucas perguntas ao Mercado Livre.

**Risco conhecido:** um aumento do Mercado Livre logo depois do dia 1º só é visto no mês seguinte.

**Descartado:** conferir o Mercado Livre todo dia, e aumentar o preço do revendedor automaticamente.
