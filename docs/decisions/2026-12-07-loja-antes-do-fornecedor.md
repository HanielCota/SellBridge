# 2026-12-07: Conectar a loja antes de escolher o fornecedor

**Decidido:** a revendedora conecta a loja primeiro e escolhe o fornecedor depois, na página Lojas, logo que a loja volta conectada. O fornecedor é perguntado uma vez só: saiu do "Meu cadastro". A ordem dos passos da Visão geral ficou: seus dados → confirmar o e-mail → conectar a loja → escolher o fornecedor da loja → publicar.

**Quem decidiu:** Guilherme, em 07/12/2026: "tem que conectar a loja primeiro dps so ai escolhe o fornecedor por conta do endereço de coiso la por conta do endereço dela do fornecedor se futuramente ela trocar de fornecedor". Em 08/12/2026 ele confirmou que cada loja pode ter fornecedores diferentes ("ter um fornecedor x na shopee e um fornecedor y no mercado livre") e mandou seguir: "coloca conectar antes como pediram".

**Por quê:** o fornecedor é da loja, não da conta. O endereço de coleta segue o fornecedor de cada pedido (na Shopee o endereço é escolhido a cada envio, entre os endereços da loja, na etapa da etiqueta de "Mande ao fornecedor"), então trocar de fornecedor não pede reconectar a loja.

**Como ficou:**

- Uma loja pode continuar com mais de um fornecedor, como já funcionava ("Adicionar fornecedor" e "Tirar fornecedor").
- O link de convite de um fornecedor (`/lojas?fornecedor=`) continua levando o fornecedor para a loja nova, sem perguntar de novo. A conta antiga que escolheu o fornecedor no cadastro e ainda não tem loja leva esse fornecedor para a primeira loja.
- Tirar um fornecedor da loja mostra, antes de confirmar, os anúncios que pausam e os pedidos dele que ainda não saíram, com o aviso de deixar o endereço de coleta dele no marketplace até esses pedidos saírem.

**Descartado:**

- Um fornecedor só por loja: a loja da Shopee com dois fornecedores funciona, e quem já tem dois na mesma loja não precisa mudar nada.
- Aviso no Mercado Livre antes do segundo fornecedor na mesma loja: fica esperando o teste real (lá a coleta é no endereço da conta). Se o teste mostrar problema, o aviso entra depois.
