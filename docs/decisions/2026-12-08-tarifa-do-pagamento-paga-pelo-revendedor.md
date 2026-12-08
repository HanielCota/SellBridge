# 2026-12-08: Tarifa do pagamento paga pelo revendedor

**Decidido por Guilherme**, em 08/12/2026: "Do dinheiro que vai para o fornecedor so desconta os 4% que é a taxa de uso do sellbridge".

## O que vale

- O fornecedor recebe o preço dos produtos menos os 4% do SellBridge, tanto no Pix quanto no cartão.
- A tarifa do Asaas é somada ao valor que o revendedor paga. O revendedor vê o total de cada forma de pagamento antes de pagar, por exemplo "Pagar R$ 58,55 no cartão" ou "Pagar R$ 57,89 no Pix" para R$ 56,90 em produtos.
- A tarifa é calculada com a tabela da própria conta Asaas do fornecedor (`GET /v3/myAccount/fees/`), com a promoção enquanto ela vale. A tabela fica guardada por 15 minutos. Se o Asaas não responder, vale a tabela padrão publicada (Pix R$ 1,99; cartão 2,99% + R$ 0,49). Nesse caso o revendedor paga um pouco mais, e o fornecedor nunca recebe menos.
- No cartão, a cobrança é o menor valor em centavos que, depois da tarifa, deixa ao fornecedor o preço inteiro dos produtos. Os 4% continuam calculados só sobre os produtos.
- Se o Asaas cobrar um centavo a mais ou a menos que o calculado, a diferença fica com o fornecedor. O extrato mostra o valor real.
- Na devolução total, tudo volta para o revendedor, inclusive a tarifa. O Asaas não devolve a tarifa dele, que sai do saldo do fornecedor, como já era antes (Guilherme, 08/12/2026: "então deixa assim ja que o asaas faz assim"). Na devolução parcial, volta só o valor dos produtos devolvidos.
- O SellBridge devolve os 4%: inteiros na devolução total e a parte proporcional na parcial (Guilherme, 08/12/2026: "Sim, devolve os 4%").
- Pagamentos abertos antes desta mudança continuam com o valor que já tinham.

## Por quê

O fornecedor cadastra o preço e quer receber esse preço menos a taxa de uso do SellBridge, como em outros sistemas de revenda: o revendedor vê o valor já com a tarifa e o fornecedor recebe o que cadastrou, menos os 4%.

## Descartado

- O fornecedor pagar a tarifa do Asaas, que era a regra até aqui.
- Somar a tarifa só no cartão e deixar o Pix como estava.
- Usar sempre a tabela padrão do Asaas. Durante a promoção, o revendedor pagaria mais do que o Asaas cobra.
