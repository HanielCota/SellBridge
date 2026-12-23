# 2026-12-21: Capa da IA diferente para cada revendedor, sem mudar o produto

**Quem decidiu:** Guilherme. Pedido do cliente: "Promete cada revendedor uma imagem diferente e titulo". Em 21/12: "focarmos no da IA o problema aqui maior por hora é a IA gerar corretamente. Tipo ficar diferente mas n deixar o produto em si diferente com outro logo caracteristica cor ou afins", "n é pra passar a qualquer custo" e "faz o que for melhor".

**O que foi decidido:**

- A capa continua em fundo branco puro. Muda só a foto: ângulo da câmera, luz e sombra (pela IA) e tamanho e posição do produto (pelo nosso código, sem custo).
- O sistema guarda a impressão digital de cada capa aceita (64 bits) e escolhe, para cada revendedor, o tamanho e a posição mais distantes das capas de todos os outros revendedores do mesmo produto e da foto do fornecedor.
- Toda capa é conferida por uma IA de visão contra a foto do fornecedor. Texto, logo, cor, estampa ou peça diferente reprova a capa, e capa reprovada ou não conferida nunca é publicada. Também reprova a que mostra um lado que a foto do fornecedor não mostra com texto, logo ou peça de outra cor inventados (22/12, depois de um aspirador que ganhou uma roda cinza). Medido em 80 capas: a regra barrou a roda nas 3 conferências e, fora do aspirador, recusou 2 de 152.
- São até 3 tentativas por pedido, cada uma com outro ângulo e outra luz. Se o produto não se mantiver em nenhuma, a publicação espera e o sistema tenta de novo sozinho, até três pedidos com 30 minutos entre eles (no pior caso, 9 imagens pagas); depois para em "Esperando a capa" até o revendedor pedir. Se as três ficarem parecidas com outra capa, vale a menos parecida.
- Sem crédito (ou sem chave) na conta da IA, a publicação tenta 3 vezes, com 1 hora entre elas, e para em "Esperando a capa"; tocar em "Gerar com a IA" recomeça a contagem (Guilherme, 22/12: "bota 3 com 1h de diferença"; antes eram 6 tentativas a cada 30 minutos). Excesso de pedidos e falha da própria foto continuam com 30 minutos de espera. Pedido que já pagou uma imagem conta nos três, seja qual for o motivo da falha.
- No máximo 100 capas pagas por hora, somando todos os revendedores e contando as que ainda estão sendo feitas. Uma capa é um pedido, de até 3 imagens: no pior caso, 300 imagens e 300 conferências por hora. Passando disso, a publicação espera sem gastar.

**Por quê:** o ângulo era o mesmo para todos, então as capas do mesmo produto saíam quase iguais, e os marketplaces tratam anúncios iguais como duplicados. Medido em 51 capas reais de 6 produtos: sem o ajuste, a capa mais parecida chegava a diferir em 0 a 7 dos 64 bits; com ele, quase sempre em 8 ou mais.

**Limites conhecidos:** a Shopee não publica como compara fotos, então isto reduz o risco e não garante. A busca por imagem reconhece o mesmo produto em qualquer foto e não é critério. Com centenas de revendedores no mesmo produto, as capas voltam a se aproximar.

**Descartado:** fundo claro ou ambientado só na Shopee (pediria uma segunda imagem para quem também vende onde o branco é obrigatório); espelhar o produto ou mudar detalhes dele para parecer diferente.

**Em aberto:** calibrar com os modelos do SellBridge depois da recarga da conta da IA; confirmar a regra de fundo do Mercado Livre para roupa.
