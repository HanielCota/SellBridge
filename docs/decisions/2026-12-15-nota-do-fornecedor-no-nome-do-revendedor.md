# 2026-12-15: A nota do fornecedor sai no nome do revendedor, e a venda à ordem sai da tela

Substitui, por enquanto, [2026-11-18: NF-e na venda à ordem](2026-11-18-nfe-venda-a-ordem.md) e [2026-12-04: Venda à ordem é uma escolha só](2026-12-04-venda-a-ordem-uma-escolha.md).

## O que foi decidido

- **Uma nota só, para o revendedor.** Quando o pedido chega ao fornecedor, a nota que ele emite pelo Bling sai sempre no nome do revendedor (quem assina o SellBridge), com o nome, o CPF e o endereço do cadastro dele, puxados sozinhos. Nunca no nome do comprador final, e nada é pedido ao canal de venda para essa nota.
- **O comprador continua recebendo a caixa.** A etiqueta do canal de venda leva o endereço dele, e a nota traz no texto "Entregar para: nome e endereço do comprador". A nota não usa o campo de local de entrega do Bling: a documentação dele não diz se o campo vira o grupo de entrega da NF-e nem se a SEFAZ aceita esse grupo sem o CPF de quem recebe.
- **Dentro ou fora do estado** compara o estado do fornecedor com o do revendedor, o destinatário. O revendedor entra como consumidor final, sem inscrição estadual.
- **Só CPF por enquanto.** Revendedor com CNPJ no cadastro também recebe no CPF do titular. A venda à ordem volta quando houver revendedor comprando por CNPJ.
- **Cadastro incompleto espera.** Sem CPF, nome ou endereço do revendedor, a nota para com o aviso ao fornecedor de que ela sai sozinha quando o revendedor completar; o revendedor vê o aviso no topo da tela, e salvar o cadastro manda as notas dele de volta para a fila.
- **A venda à ordem sai da tela Marca.** Quem tinha escolhido passa para a nota no nome do revendedor; a escolha antiga, as naturezas de operação e os CFOPs ficam guardados. Notas da venda à ordem já começadas terminam como estavam.
- **Notas paradas por falta do CPF do comprador.** As que pararam porque não deu para ler o CPF voltam sozinhas para a fila. As que pararam com o aviso "Emita esta nota direto no Bling" esperam o toque do fornecedor em "Tentar de novo", com o aviso "Esta nota já pode sair. Antes de tocar em Tentar de novo, confira no Bling se você já emitiu a nota deste pedido, para não sair duas." (16/12/2026): se ele emitiu na mão sem o número do pedido, a busca no Bling não acha e sairia uma segunda nota. Antes de emitir qualquer uma delas, o sistema procura no Bling do fornecedor uma nota já enviada com o número desse pedido e, se achar, não emite outra.

## Por quê

A Shopee esconde o CPF do comprador nas lojas de pessoa física, e a nota direta para o comprador parava com "O canal de venda não informou o CPF ou CNPJ do comprador". A venda à ordem só serve para revendedor com empresa, que emite a própria nota. Como ainda não há revendedor com CNPJ, ela fica guardada para não dar trabalho antes da hora; nas palavras do Guilherme em 15/12/2026, a orientação que ele recebeu foi "para n sofrer antecipadamente" porque "n tem revendedor cnpj".

## Quem decidiu

Guilherme, na reunião de 14/12/2026: "quando vem pedido o bling tem que puxar os dados do revendedor pra emitir a nota. Nunca puxa o nome do cleinte final na nota e sim no revendedor [...] A venda a ordem por hora n precisa vamos so no cpf por enquanto", e "urgente". Os detalhes (endereço de entrega no texto da nota, todos os fornecedores trocados, CNPJ no CPF do titular, notas paradas mandadas de novo uma vez com a busca no Bling) ele aprovou em 15/12/2026 com "começa". Em 16/12/2026, sobre as notas cujo aviso mandava emitir na mão: "esperar um toque", com o aviso que pede para conferir no Bling ("eu gostei da primeira").

## O que foi descartado

- **Endereço de entrega no campo próprio do Bling:** sem confirmação de que a nota sai sem o CPF de quem recebe.
- **Mandar as notas paradas de novo sem procurar no Bling:** quem emitiu na mão ficaria com nota em dobro.
- **Deixar cada fornecedor clicar em "Tentar de novo" nota por nota:** funciona, mas deixa as notas paradas até alguém lembrar.
