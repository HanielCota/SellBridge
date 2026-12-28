# 2026-12-27: Vendas antigas de loja conectada

**Decisão:** a data da primeira conexão decide se a venda entra; a situação do envio no marketplace decide se ela vai sozinha ao fornecedor.

- **Venda anterior à primeira conexão** (`store_connections.connected_at`, que não muda ao reconectar): não entra, mesmo que mude depois ou ainda não tenha sido enviada. A que já estava gravada continua na lista, mas não é encaminhada sozinha.
- **Venda do intervalo em que a loja ficou fora:** entra ao reconectar, tenha a loja perdido o acesso ou sido desconectada pelo revendedor. A busca volta até 30 dias, nunca antes da primeira conexão, e vale também para a loja reconectada pela Loja Pronta.
- **Antes de todo encaminhamento automático** o worker pergunta ao marketplace onde está o pacote:
  - ninguém mexeu: vai ao fornecedor, uma vez só;
  - etiqueta já gerada: fica para o revendedor, que ainda pode encaminhar;
  - já enviado ou entregue: a venda passa a essa situação e conta só nos números.
- **Loja que passou por outra conta:** a venda que a outra conta já tem não entra de novo.
- **Venda digitada à mão** com o mesmo número continua sendo reconhecida como a mesma, mesmo anterior à conexão.

**Por quê:** a Shopee lista pedidos pela data de atualização, então uma venda antiga que mudava entrava como nova. No Mercado Livre o pedido continua "pago" depois de enviado; só o envio conta que ele já saiu. Nos dois casos o fornecedor podia mandar um segundo pacote.

**Quem decidiu:** Guilherme, em 27/12/2026, ao aprovar a tabela de casos: "Pode fazer".

**Consequências:**

- O encaminhamento da Shopee, que usava só o endereço guardado, agora faz uma leitura do pedido e precisa da loja com acesso. Sem acesso ele tenta de novo por cerca de meia hora; depois, a reconexão pede outra vez.
- Envio do Mercado Livre parado depois de pronto (`stale_ready_to_ship`, que vem sem dizer se a etiqueta saiu) fica para o revendedor.
- Situação de envio que o código não conhece conta como "ninguém mexeu", para não travar vendas normais.

**Descartado:** barrar a venda antiga dentro de `upsertMarketplaceOrder` (a regra é da chegada pelo marketplace, não de toda gravação) e pedir ao revendedor que confirme cada venda antiga (dependeria de um passo manual).

**Não confirmado:** que `PROCESSED` na Shopee significa etiqueta já gerada vem da leitura da documentação, não de um teste numa loja real.
