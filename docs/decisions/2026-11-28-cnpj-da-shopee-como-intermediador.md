# 2026-11-28: CNPJ da Shopee como intermediador, preenchido e editável

Na nota de venda que o Bling do revendedor emite para um pedido da Shopee, o intermediador é a Shopee. Decisão do Guilherme em 28/11/2026: "Sim, pode fazer", depois de recusar o campo vazio para o vendedor preencher ("a gente vende pra vendedores normais não para empresas gigantes que pagam contador") e de ver que o número fixo no código ia contra a decisão de 20/11 (`2026-11-20-nota-do-revendedor-pelo-bling.md`: os códigos fiscais vêm preenchidos e ficam editáveis).

- **O número:** 35.635.824/0001-12. A página "Sobre Nós" da Shopee diz que a operação no Brasil é da SHPS Tecnologia e Serviços Ltda, e o cadastro público de CNPJ da Receita mostra esse número como da SHPS, ativa, com atividade de intermediação. As duas fontes foram conferidas em 28/11/2026.
- **Como fica:** o campo "CNPJ da Shopee (intermediador)" aparece em Integrações › Bling, ao lado do campo do Mercado Livre. Ele já vem preenchido, então o vendedor não digita nada, e quem tem contador pode trocar. As configurações salvas antes recebem o número sozinhas, sem migração.
- **Prática de mercado:** o Bling preenche o intermediador sozinho nos pedidos da Shopee e do Mercado Livre (post do Bling sobre a NT 2020.006, fev/2026).
- **Quem vende com CPF:** não é afetado, porque a nota de venda só existe para quem tem CNPJ.
- **Descartado:**
  - Campo vazio para o revendedor preencher: o público é de vendedores comuns, muitos sem contador.
  - Configuração no servidor: alguém da equipe teria que preencher antes de ligar, e a nota pararia se esquecesse.
  - Número fixo, sem poder mudar: tiraria a escolha do contador e iria contra a decisão de 20/11.
