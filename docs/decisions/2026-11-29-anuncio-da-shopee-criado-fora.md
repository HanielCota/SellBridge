# 2026-11-29: pedido de anúncio da Shopee criado fora do SellBridge

Enquanto a Shopee recusava as nossas publicações (faltava o CEST, corrigido no PR 419), revendedores da StockShopp criaram o anúncio direto na Shopee. As vendas desses anúncios chegavam sem produto do SellBridge e não podiam ir ao fornecedor (pedidos 261129HHM2FJFQ e 261129HDNTPYVX, vídeo de 29/11). Decisão do Guilherme em 29/11/2026: "Opção 1".

- **Como fica:** no pedido travado, o item ganha o botão "Escolher o produto". O revendedor busca no catálogo (a busca já começa com o nome do anúncio), vê foto, fornecedor e custo, e confirma. O item passa a ter o custo do produto naquela hora e reserva o estoque, e o resto (pagamento ao fornecedor, taxa, reembolso) segue o caminho normal.
- **Lembra o anúncio:** o pedido passa a guardar o número do anúncio da Shopee de cada item (migração 0122). Ao ligar, o SellBridge lembra "este anúncio é este produto": as próximas vendas dele já chegam ligadas, e as outras vendas paradas do mesmo anúncio são ligadas junto. Pedidos que chegaram antes da migração (os dois do vídeo) são liberados um a um, porque não têm o número do anúncio guardado.
- **Limites:** só pedidos da Shopee e só antes de enviar ao fornecedor. Depois do envio, trocar o produto é com a equipe. Se o fornecedor apagar o produto, a ligação some junto.
- **Descartado:**
  - Ligar só no pedido, sem lembrar o anúncio: cada venda nova pediria a escolha de novo.
  - Ligar sozinho pelo código (SKU): só funciona se o revendedor digitou o código do fornecedor no anúncio, e dois fornecedores podem ter o mesmo código; ligar errado paga o fornecedor errado.
  - Só o admin ligar: deixaria a equipe como gargalo de todo pedido.
