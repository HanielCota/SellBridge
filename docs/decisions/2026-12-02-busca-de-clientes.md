# 2026-12-02: Busca de clientes por palavras soltas

**O que foi decidido:** a busca da página Clientes (equipe) separa o texto em palavras. Cada palavra precisa aparecer em pelo menos um destes lugares: nome da pessoa, e-mail, nome de um perfil de vendedor de que ela é dona ou nome de uma loja ainda conectada a um desses perfis. As palavras valem em qualquer ordem, sem diferença de acento nem de maiúscula ("modamix carlos" acha o Carlos da loja SHOPP MODAMIX; "joao" acha "João"). Busca vazia ou só com espaços continua listando todos.

**Por quê:** na reunião de 01/12 (item 31 da memória do projeto) a busca "carlos henrique modamix" não achou o cliente. Antes ela procurava a frase inteira só no nome e no e-mail, diferenciando acentos.

**Quem decidiu:** Guilherme, em 02/12/2026: "É bom fazer as correções mas esse caso em especifico acho que era pq a conta dele era admin e por isso não tava aparecendo na aba de clientes." A conta de equipe continua fora da lista; mostrá-la com um selo é o item 55, tratado à parte.

**Como:** usa a função `sellbridge_fold` que já existe (migração 0023), sem migração nova nem extensão. Continua sendo uma consulta só. Com 5.000 clientes de teste e duas lojas cada, a busca não deixou a lista mais lenta que a lista sem busca (a maior parte do tempo vem dos números de saúde), então não entrou índice.

**Descartado:** procurar em lojas desconectadas (a tela de lojas também as esconde) e buscar por CPF, CNPJ ou razão social (ninguém pediu).
