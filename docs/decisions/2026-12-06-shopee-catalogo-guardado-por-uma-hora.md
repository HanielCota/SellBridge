# 2026-12-06: Catálogo da Shopee guardado na memória por uma hora

## O que foi decidido

A árvore de categorias (`v2.product.get_category`), os atributos de cada categoria (`v2.product.get_attribute_tree`) e as páginas de marcas (`v2.product.get_brand_list`) ficam guardados na memória de cada processo (site e worker) por uma hora, em vez de serem lidos da Shopee a cada publicação.

- Cada resposta é guardada por loja: nada lido para uma loja é usado em outra.
- Limites: 20 árvores, 200 categorias com atributos e 500 páginas de marcas. Passou do limite, a entrada mais antiga sai.
- Leitura que falhou não é guardada.
- Se a Shopee sugerir uma categoria que a árvore guardada não tem, e nenhuma outra sugestão servir, a árvore é descartada e lida de novo na hora.
- Se a Shopee mudar algo numa categoria já guardada (uma pergunta obrigatória nova, por exemplo), a publicação nela pode ser recusada até a cópia vencer, no máximo uma hora.

## Por quê

Auditoria de 06/12/2026, achado 10: uma publicação fazia de 15 a 39 chamadas (com 9 fotos e de 1 a 25 páginas de marcas), e uma publicação em massa podia bater o limite diário do aplicativo inteiro. Com a cópia já feita, a mesma publicação faz 12.

## Quem decidiu

Guilherme, em 06/12/2026: "Opção 1, pode fazer".

## O que foi descartado

- **Guardar no Redis, por 24 horas, compartilhado entre site e worker.** Economiza pouco a mais (publicação em massa acontece em minutos), uma mudança da Shopee levaria até um dia para aparecer, e exigia mexer em arquivos que outros trabalhos estavam usando.
- **Guardar os canais de envio da loja.** Mudam quando a revenda liga ou desliga um canal na Central do Vendedor; continuam lidos a cada publicação.
