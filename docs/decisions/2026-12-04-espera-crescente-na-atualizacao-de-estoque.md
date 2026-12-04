# 2026-12-04: Espera crescente na atualização de estoque e preço

**Decidido:** quando a atualização de estoque e preço de um anúncio falha com um erro que tentar de novo não resolve, o robô espaça as tentativas desse anúncio: a primeira falha tenta de novo na rodada seguinte (15 min), e a partir da segunda seguida espera 30 min, 1 h, 2 h, 4 h e no máximo 6 h. Erro passageiro (demora, Shopee fora do ar, limite de chamadas) continua sendo tentado a cada 15 min e não conta. Um acerto zera a contagem. Só a primeira falha da sequência vira problema no Admin › Problemas; as repetições ficam no registro como informação.

**Por quê:** entre 29/11 e 30/11 uma mudança na resposta da Shopee fez cerca de 170 anúncios falharem a cada 15 minutos, 13.307 vezes em 19 horas, até a correção entrar no ar. Sem um freio por anúncio, qualquer erro novo desse tipo se repete igual.

**Quem decidiu:** Guilherme, 04/12/2026, escolhendo a "Opção A (contador)".

**Descartado:** esperar 1 hora depois de qualquer falha, sem mudar o banco (atrasaria o estoque numa queda passageira da Shopee); consultar a situação do anúncio na Shopee antes de cada atualização (dobraria as chamadas). Os textos de erro que o revendedor vê ficam como estão (Guilherme, 04/12: "Deixa o texto como ta eu quero que informações é para o suporte nos erros e não pro cliente").
