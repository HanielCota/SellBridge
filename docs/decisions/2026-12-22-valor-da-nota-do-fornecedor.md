# 2026-12-22: A nota do fornecedor sai com o preço que ele cobra do revendedor

Completa [2026-12-15: A nota do fornecedor sai no nome do revendedor](2026-12-15-nota-do-fornecedor-no-nome-do-revendedor.md), que mudou o destinatário da nota e não falou do valor.

**Decidido por:** Guilherme, em 22/12/2026 ("prioridade aqui"), depois da mensagem do cliente: "saiu uma venda de 17,90, o sistema enviou para o Bling uma nota de 39,90, provavelmente mandou o valor que a cliente vendeu na shopee, e nao o valor que o fornecedor vendeu! ISSO É URGENTE, O IMPOSTO É COBRADO EM CIMA DO VALOR DA NOTA!".

- **O valor de cada produto na nota é o preço do fornecedor no dia da venda**, o mesmo que a tela do pedido mostra em "vendido por". É o preço cheio, antes dos 4% do SellBridge, e sem o custo do pagamento que o revendedor vê dentro do preço dele. No banco é `order_items.unit_cost_cents`.
- **O rascunho é conferido antes de ir para a SEFAZ.** Um pedido de venda ou uma nota que uma tentativa anterior deixou no Bling pode ter o valor antigo. Se algum produto do rascunho não somar o preço do fornecedor, a nota para e o aviso diz os dois valores e o que apagar no Bling.
- **A conferência olha os produtos, não o total da nota.** No Bling, `valorNota` pode trazer frete, IPI e ICMS-ST das configurações do fornecedor, e uma nota certa pararia por isso. O valor por unidade vem em `itens[].valor` (OpenAPI oficial do Bling, `GET /nfe/{idNotaFiscal}`, lida em 22/12/2026).
- **Sem o preço do fornecedor, a nota não sai.** Preço zerado ou inválido no pedido para a nota com o motivo, antes de qualquer chamada ao Bling.
- **A busca por nota feita à mão não muda.** Ela continua aceitando o valor da venda ou o do fornecedor, porque as notas antigas saíam no nome do comprador, com o valor da venda.

**Por quê:** desde 14/12/2026 a nota é a venda do fornecedor para o revendedor. O imposto do fornecedor é calculado sobre o valor dela, e com o preço do canal de venda ele pagava imposto sobre um dinheiro que não recebeu.

**Descartado:** comparar só o total da nota (pararia nota certa com frete ou imposto por fora) e corrigir o rascunho antigo sozinho no Bling (mexeria num documento que o fornecedor pode ter editado).
