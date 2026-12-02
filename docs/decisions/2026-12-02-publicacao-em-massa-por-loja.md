# 2026-12-02: Publicação em massa decide "já publicado" loja por loja

**O que foi decidido:** na publicação em massa do Catálogo, "já publicado" vale para cada loja escolhida, como já valia na publicação de um produto só e na de grade (regra de 18/11/2026: nunca dois anúncios do mesmo produto na mesma loja).

- Um produto publicado só na loja A vai para a loja B quando o revendedor escolhe B.
- Mandar de novo só para a loja A continua recusado como "já publicado".
- Se ele escolhe A e B de uma vez, o produto vai só para B; a A fica com o anúncio que já tinha, e só a B conta na cota do plano.
- No Catálogo, o selo "Publicado" e o filtro "Ocultar publicados" valem para a loja escolhida no topo da tela.
- A API pública não tem loja escolhida e continua dizendo "publicado em qualquer loja".

**Por quê:** a auditoria de produção de 01/12/2026 (item 4) achou no registro do servidor "Nenhum produto pode ser publicado: … (já publicado)" para um produto que só estava em outra loja. A publicação em massa conferia "publicado em qualquer loja", enquanto os outros caminhos conferiam loja por loja, e o filtro do Catálogo escondia o produto da loja onde ele faltava.

**Quem decidiu:** Guilherme, em 02/12/2026: "Entendi, pode fazer".

**Descartado:** mostrar como pulado ("já publicado na loja A") o produto que vai para outra loja do mesmo lote. Ele foi publicado onde faltava, então o resultado não aponta nada a corrigir.
