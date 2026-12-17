# 2026-12-15: Preço do revendedor com o custo do pagamento dentro

**Decidido por:** Guilherme, em 15/12/2026.

- O revendedor vê, em toda tela e na API, um preço só por produto: o do fornecedor com o custo do pagamento já dentro. Nenhuma tela, ajuda, contrato ou termo explica esse custo.
- Na hora de pagar, a tela mostra um valor e a escolha entre cartão e Pix; o valor acompanha a escolha. O Pix nunca sai mais caro que o cartão. Fora do pagamento, vale o valor do cartão.
- O custo vem da tabela da conta Asaas de cada fornecedor (guardada por 15 minutos) e, se ela não responder ou vier zerada, da tabela padrão do Asaas. Fornecedor no Mercado Pago não tem nada somado.
- Os 4% do SellBridge continuam saindo da parte do fornecedor, como no contrato. O fornecedor recebe o preço dele menos os 4%.
- O banco guarda o custo do fornecedor como sempre: a conta é feita só na hora de mostrar (`resellerPriceCents` em `packages/shared/src/domain/payer-fee.ts`). Pedido já pago não muda; pedido não pago cobra o valor novo.
- O financeiro soma ao custo do pedido o valor cobrado no pagamento; enquanto o envio não foi pago, uma estimativa pela tabela padrão.

**Descartado:** dois preços na vitrine (cartão e Pix lado a lado) e mostrar o custo do pagamento como linha separada.
