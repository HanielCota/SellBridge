# 2026-12-03: O worker para sem cortar trabalho no deploy

**Decidido:** quando o deploy manda o worker parar, ele não começa nada novo. A atualização de estoque e preço dos anúncios para antes do próximo anúncio. A baixa de estoque no Bling termina a que está em andamento e não começa a próxima. As que ficaram continuam na fila, sem gastar tentativa, e o worker novo as faz no minuto seguinte. O limite de 25 segundos continua. Se algum trabalho ainda estiver rodando quando ele vence, cada um vira uma linha no histórico (`worker.job_cut_at_shutdown`), com a fila e há quanto tempo rodava.

**Por quê:** item 17 da auditoria de produção de 01/12. No deploy, o Coolify espera 30 segundos e então mata o worker. A atualização de estoque podia rodar até 4 minutos e era cortada no meio de um anúncio. Uma baixa no Bling cortada no meio vira "incerta" e vai para a equipe conferir à mão. O worker antigo e o novo já ficam uns 30 segundos rodando juntos em todo deploy, então parar cedo não deixa nada sem dono.

**Quem decidiu:** Guilherme, em 03/12/2026: "bora de a".

**Descartado:**

- **Opção B (aumentar o tempo de espera do Coolify):** só ajuda o trabalho que já está no meio e leva entre 25 e 55 segundos, e exige mudar a configuração do Coolify. Com o registro de cada trabalho cortado, dá para decidir isso depois, olhando os dados.
- **Cortar mais cedo (antes dos 25 s):** perderia trabalho que termina a tempo.
