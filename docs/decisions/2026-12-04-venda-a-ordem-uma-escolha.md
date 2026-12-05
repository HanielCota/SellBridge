# 2026-12-04: Venda à ordem é uma escolha só, e quem está em "direto" é perguntado

## O que foi decidido

- **Uma escolha só.** Em Marca, "Como sai a nota" decide também se as notas saem pelo Bling. Salvar "Venda à ordem" (pelo fornecedor ou pela equipe) liga as notas no Bling conectado; conectar o Bling já em venda à ordem também. Na venda à ordem não há mais a chave "Nota fiscal pelo Bling": no lugar dela, um selo diz onde as notas estão (ligada desde, liga ao salvar, falta conectar o Bling). Para parar as notas, o fornecedor escolhe "Direto para o cliente". No modelo direto a chave continua, porque ali o fornecedor pode emitir a nota no próprio sistema.
- **Fornecedores que já existem (opção A, só avisar).** Nada muda sozinho. Quem está em "Direto para o cliente" sem ter escolhido (perfil salvo antes da venda à ordem, que lê como direto) vê em "Precisa de você" e em Marca: "Confira como sai a sua nota". Ele escolhe "Venda à ordem" e salva, ou clica em "Manter direto para o cliente", que fica guardado (`suppliers.direct_invoice_kept_at`) e o aviso some.
- **Venda à ordem com as notas desligadas de antes desta mudança** continua avisada e ganha o botão "Ligar as notas pelo Bling", com a mesma confirmação de antes.

## Por quê

O passeio de 21/11 achou que a nota da venda à ordem podia ficar desligada sem ninguém saber: eram duas escolhas, e o padrão era "direto". O #356 juntou as duas na mesma tela e pôs um aviso, mas ainda dava para escolher venda à ordem e deixar a nota desligada.

## Quem decidiu

Guilherme, em 04/12/2026, pedindo "Quais? Resolva". Perguntado sobre os fornecedores existentes, respondeu "eu n sei qual é a melhor forma"; o chat seguiu a recomendação A, avisada a ele no mesmo dia, que pode mudar.

## O que foi descartado

- **Trocar todos para venda à ordem (opção B):** as próximas vendas desses fornecedores passariam a esperar a nota do revendedor antes da etiqueta, sem eles nem o contador saberem, e nota fiscal emitida não se desfaz.
- **Deixar a chave também na venda à ordem:** é o que permitia a nota ficar desligada.
