# 2026-12-02: Falha repetida alerta uma vez só

Pedido do Guilherme em 02/12/2026 ("Abre mais um chat ai com mais um problema"), decidido no mesmo dia com "Pode fazer assim". Duas falhas que ficaram quebradas mandaram 66 alertas ao Discord, um a cada 15 minutos (loja de teste da Shopee sem acesso em 29/11; Bling de um fornecedor sem permissão de 21/11 a 22/11).

- **A mesma falha:** mesmo evento, mesma coisa (o `problemKey` do log, que nomeia a loja ou o fornecedor) e mesmo motivo, com ids e números à parte. É a mesma impressão digital da página Problemas, mais a fila.
- **Quando quebra:** um alerta. **Enquanto continua:** no máximo um lembrete por dia, com desde quando e quantas vezes. **Quando volta:** um "voltou a funcionar" depois de 2 horas sem repetir; uma falha que aconteceu uma vez só não ganha esse aviso.
- **Outro motivo** na mesma loja ou fornecedor alerta na hora. Para um defeito que solta muitos motivos diferentes, um mesmo evento e fila abre no máximo 5 alertas novos a cada 5 minutos.
- **Onde fica a memória:** no próprio processo (web e robô), sem banco nem Redis, para não mexer na inicialização do robô nem criar migração. Consequência aceita: depois de cada deploy, uma falha que continua quebrada alerta uma vez de novo, e um "voltou a funcionar" que estava contando pode não chegar.
- **Problemas** não mudou: já juntava a mesma falha numa linha, com a primeira vez, a última e quantas vezes.
- Descartado: guardar no Redis ou no banco (exigiria mexer na inicialização do robô, que outra branch está alterando) e marcar como resolvido na página Problemas quando volta (fora do pedido).
