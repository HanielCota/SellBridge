# 2026-12-02: consulta do CNPJ com nome próprio e uma reserva

Em produção, a consulta do CNPJ de fornecedor novo recebia "acesso negado" (HTTP 403) da BrasilAPI, e a aprovação ficava "em análise" por cerca de 1 hora, até cair na fila da equipe. Decisão do Guilherme em 02/12/2026: "Pode seguir".

- **Causa:** a BrasilAPI fica atrás do filtro de robôs da Vercel, que recusa o nome padrão que o Node manda nas consultas ("node") antes de a API rodar. Confirmado por um mantenedor no [pedido 826](https://github.com/BrasilAPI/BrasilAPI/issues/826) do GitHub da BrasilAPI (09/08/2026). Com outro nome, a consulta responde.
- **Nome próprio:** toda consulta se identifica como `SellBridge/1.0 (supplier CNPJ check)`.
- **Reserva:** se a BrasilAPI não responder (erro, demora de 6 s ou resposta fora do formato), o sistema pergunta na hora à [Minha Receita](https://docs.minhareceita.org), gratuita, sem cadastro e sem limite de uso declarado, com os mesmos dados abertos da Receita e os mesmos campos da BrasilAPI. Também não tem garantia de funcionamento. "CNPJ não existe" ou "CNPJ inválido" da BrasilAPI já são resposta e não vão para a reserva.
- **As duas fora do ar:** o fornecedor lê "Estamos consultando seu CNPJ na Receita. Isso pode levar um tempo.", texto que o Guilherme escolheu em 02/12/2026 ("Troca so o texto para: Estamos consultando seu CNPJ na Receita. Isso pode levar um tempo."), no lugar de "Isso leva alguns minutos.". A falha aparece para a equipe em Problemas (área "Outro") com o motivo. As regras de aprovação e o prazo de 1 hora não mudaram.
- **Configuração:** nenhuma variável nova. `CNPJ_LOOKUP_URL` continua só para os testes; quando ela aponta para o substituto dos testes, a reserva não é usada, e nenhum teste chama uma consulta real.
- **Descartado:** um aviso novo ao fornecedor dizendo que a consulta estava demorando e que o sistema tentaria de novo; CNPJ.ws pública (só 3 consultas por minuto) e ReceitaWS (página sem limites publicados).
