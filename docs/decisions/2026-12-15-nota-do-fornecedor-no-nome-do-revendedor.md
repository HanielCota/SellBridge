# 2026-12-15: A nota do fornecedor sai no nome do revendedor, e a venda à ordem sai da tela

Substitui, por enquanto, [2026-11-18: NF-e na venda à ordem](2026-11-18-nfe-venda-a-ordem.md) e [2026-12-04: Venda à ordem é uma escolha só](2026-12-04-venda-a-ordem-uma-escolha.md).

## O que foi decidido

- **Uma nota só, para o revendedor.** Quando o pedido chega ao fornecedor, a nota que ele emite pelo Bling sai sempre no nome do revendedor (quem assina o SellBridge), com o nome, o CPF e o endereço do cadastro dele, puxados sozinhos. Nunca no nome do comprador final, e nada é pedido ao canal de venda para essa nota.
- **O comprador continua recebendo a caixa.** A etiqueta do canal de venda leva o endereço dele, e a nota traz no texto "Entregar para: nome e endereço do comprador". A nota não usa o campo de local de entrega do Bling: a documentação dele não diz se o campo vira o grupo de entrega da NF-e nem se a SEFAZ aceita esse grupo sem o CPF de quem recebe.
- **Dentro ou fora do estado** compara o estado do fornecedor com o do revendedor, o destinatário. O revendedor entra como consumidor final, sem inscrição estadual.
- **Só CPF por enquanto.** Revendedor com CNPJ no cadastro também recebe no CPF do titular. A venda à ordem volta quando houver revendedor comprando por CNPJ.
- **Cadastro incompleto espera.** Sem CPF, nome ou endereço do revendedor, a nota para com o aviso ao fornecedor de que ela sai sozinha quando o revendedor completar; o revendedor vê o aviso no topo da tela, e salvar o cadastro manda as notas dele de volta para a fila.
- **A venda à ordem sai da tela Marca.** Quem tinha escolhido passa para a nota no nome do revendedor; a escolha antiga, as naturezas de operação e os CFOPs ficam guardados. Notas da venda à ordem já começadas terminam como estavam.
- **Notas paradas por falta do CPF do comprador.** Voltam sozinhas para a fila (16/12/2026). Antes de emitir cada uma, o sistema procura no Bling do fornecedor uma nota deste pedido que ele possa ter emitido na mão: primeiro pelo número do pedido; depois, entre as notas de saída desde o dia do pedido, uma no nome do comprador ou do revendedor (sem diferença de maiúsculas, acentos ou espaços) com os mesmos produtos ou o mesmo valor total. Achou uma emitida: ela vira a nota do pedido, mesmo no nome do comprador (era a regra até 14/12), e nada sai em dobro. Achou uma não enviada ou recusada: a nota para e o fornecedor resolve no Bling e toca em "Tentar de novo". Só canceladas ou nenhuma: a nota sai no nome do revendedor. Mais de uma emitida, ou notas demais para conferir (mais de 500 desde o pedido): a nota para e o fornecedor confere. Uma nota do Bling só serve para um pedido. Escapa só a nota emitida fora do Bling ou com outro nome: aí sai uma segunda, e o fornecedor cancela uma.
- **Pedido sem o nome do comprador** (Shopee de loja pessoa física, 16/12/2026). A nota feita à mão saiu com o nome da etiqueta, que o pedido não traz. Se o Bling tem, desde o dia do pedido, uma nota com os mesmos produtos ou o mesmo valor no nome de outra pessoa, o sistema não emite nem adota: para e pede ao fornecedor para conferir no Bling. O "Tentar de novo" depois desse aviso quer dizer que ele conferiu e a nota não saiu, então a nota é emitida sem procurar de novo.

## Por quê

A Shopee esconde o CPF do comprador nas lojas de pessoa física, e a nota direta para o comprador parava com "O canal de venda não informou o CPF ou CNPJ do comprador". A venda à ordem só serve para revendedor com empresa, que emite a própria nota. Como ainda não há revendedor com CNPJ, ela fica guardada para não dar trabalho antes da hora; nas palavras do Guilherme em 15/12/2026, a orientação que ele recebeu foi "para n sofrer antecipadamente" porque "n tem revendedor cnpj".

## Quem decidiu

Guilherme, na reunião de 14/12/2026: "quando vem pedido o bling tem que puxar os dados do revendedor pra emitir a nota. Nunca puxa o nome do cleinte final na nota e sim no revendedor [...] A venda a ordem por hora n precisa vamos so no cpf por enquanto", e "urgente". Os detalhes (endereço de entrega no texto da nota, todos os fornecedores trocados, CNPJ no CPF do titular, notas paradas mandadas de novo uma vez com a busca no Bling) ele aprovou em 15/12/2026 com "começa". Em 16/12/2026, sobre as notas cujo aviso mandava emitir na mão, depois de uma pergunta com dois botões ao fornecedor: "acredito que tenha uma forma melhor de abordar tudo isso", "o ponto é da pra descobrir ou n se ja mandou qp é integrado com o bling", e "Busca automatica".

## O que foi descartado

- **Endereço de entrega no campo próprio do Bling:** sem confirmação de que a nota sai sem o CPF de quem recebe.
- **Mandar as notas paradas de novo sem procurar no Bling:** quem emitiu na mão ficaria com nota em dobro.
- **Deixar cada fornecedor clicar em "Tentar de novo" nota por nota:** funciona, mas deixa as notas paradas até alguém lembrar.
- **Perguntar ao fornecedor se já emitiu ("Sim, já emiti" / "Ainda não, emitir agora"):** joga nele uma dúvida que o sistema tira sozinho no Bling, e um toque errado deixaria o pedido sem nota.
