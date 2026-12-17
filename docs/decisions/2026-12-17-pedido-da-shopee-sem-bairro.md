# 2026-12-17: Pedido da Shopee sem bairro segue para o fornecedor

**Decidido por:** Guilherme, em 17/12/2026 ("pode ser assim").

- A Shopee pode mandar a venda sem bairro (a documentação dela diz que o campo depende da região; acontece na retirada em agência). Nesses pedidos o bairro fica opcional: o pedido vai ao fornecedor com o bairro em branco, à mão ou pelo envio automático.
- O site não preenche o bairro por conta própria (nem pelo CEP, nem tirando do endereço completo): não afirma um dado que a Shopee não mandou. O fornecedor entrega com a etiqueta oficial da Shopee, que já tem o endereço.
- Nos outros marketplaces e nos pedidos manuais o bairro continua obrigatório.
- Regra em `deliveryAddressSchemaFor` (`packages/shared/src/schemas/fulfillment.ts`); o servidor confere pelo marketplace da loja do pedido.

**Descartado:** preencher o bairro pelo CEP (pode trazer o nome oficial dos Correios, diferente do usado, ou um bairro errado) e tirar o bairro do texto do endereço completo (formato muda de pedido para pedido).
