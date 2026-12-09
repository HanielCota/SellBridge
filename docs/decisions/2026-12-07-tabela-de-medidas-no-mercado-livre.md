# 2026-12-07: Tabela de medidas nos anúncios de moda do Mercado Livre

## O que foi decidido

Em duas etapas.

**Agora (A):**

- A recusa `missing.fashion_grid.grid_id.values` deixa de aparecer como "motivo que ainda não sabemos explicar" e diz o que fazer.
- Antes de enviar um anúncio numa categoria que usa tabela de medidas (a ficha da categoria tem um campo do tipo `grid_id`), o SellBridge procura na conta do revendedor uma tabela que sirva: a mesma categoria, gênero e marca, e uma linha com o tamanho do produto. Vale a tabela do próprio revendedor primeiro, depois a da marca, depois a padrão do Mercado Livre. Achou: o anúncio sai ligado a ela (`SIZE_GRID_ID` e `SIZE_GRID_ROW_ID`). Não achou: o anúncio segue sem tabela, porque a ficha da categoria não marca a tabela como obrigatória e parar aqui poderia barrar um anúncio que o Mercado Livre aceitaria; se ele recusar, o revendedor lê a mensagem clara.

**Depois (B), num trabalho separado:**

- O fornecedor preenche as medidas de cada tamanho no cadastro do produto (as colunas vêm da ficha do Mercado Livre para aquela peça), e o SellBridge cria a tabela sozinho na conta de cada revendedor.

## Por quê

Em roupas, o Mercado Livre só aceita uma tabela própria de cada vendedor, com medidas reais em centímetros por tamanho (documentação oficial "Gerenciar tabela de medidas", lida em 06/12/2026). Só o fornecedor tem essas medidas. A etapa A tira já a mensagem confusa (57 recusas até 07/12 00:25) e aproveita a tabela que o revendedor já tenha. A etapa B é o que faz os anúncios de moda publicarem sem esforço do revendedor.

## Quem decidiu

Guilherme, em 07/12/2026: "pode fazer A agora e B depois".

## O que foi descartado

- **O revendedor escolher a tabela de cada produto.** É o jeito mais comum no mercado, mas o revendedor é leigo, não tem as medidas e cada um repetiria o mesmo trabalho para o mesmo produto.
- **Só a tabela pronta do Mercado Livre.** Cobre parte dos calçados e nenhuma roupa.

## Atualização de 08/12/2026: a etapa B fica automática

Guilherme, em 07/12/2026: "Eu falo no sellbridge ele nào vai mexer" e, em seguida, "Coloca o campo novo mas ele ja vem preenchido"; em 08/12/2026: "Faz a B logo".

- **B1 (agora, sem tela):** quando nenhuma tabela da conta serve, o SellBridge cria sozinho uma tabela personalizada (SPECIFIC) na conta do revendedor, com medidas padrão de corpo por gênero e tamanho (letras PP a XGG, numeração e calçados 33 a 46 pelo comprimento do pé). As colunas vêm da ficha da tabela daquele domínio, lida na hora com o token da loja (`technical_specs?section=grids`). Se a ficha pedir uma medida que as tabelas padrão não têm, ou o tamanho não estiver nelas (infantil, "Único"), nada é criado e o anúncio segue como na etapa A. Os anúncios seguintes da mesma categoria, gênero e marca acham essa tabela na busca.
- **Medidas padrão:** tabela comum do mercado brasileiro, porque a escolha da fonte ficou em aberto e o pedido era de rapidez. Podem ser trocadas pelas normas da ABNT (NBR 16933 e 16060, pagas) depois, sem mexer no resto.
- **B2 (depois):** o campo de medidas no cadastro do fornecedor, já preenchido com essas medidas padrão, para ele ajustar se quiser.
- **Ainda não provado numa conta real:** o formato da ficha e da criação segue a documentação oficial; os registros `mercado_livre.size_chart_created`, `size_chart_not_creatable` e `size_chart_creation_refused` mostram em produção o que o Mercado Livre aceitou ou pediu.
