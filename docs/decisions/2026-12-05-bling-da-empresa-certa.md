# 2026-12-05: O Bling conectado tem que ser da própria empresa

**Decidido:** o CNPJ da conta Bling é conferido com o CNPJ da empresa no SellBridge em dois momentos.

1. **Ao conectar** (revendedora, fornecedor e visita do suporte): se o CNPJ do Bling não for o da empresa, a conexão não é salva e a tela diz que aquele Bling é de outra empresa e que é preciso entrar no Bling da própria empresa e conectar de novo. Fornecedor que ainda não preencheu o CNPJ em Marca conecta normalmente; a conferência fica para a hora da nota.
2. **Antes de cada nota** (nota do fornecedor, nota de venda à ordem e nota de venda da revendedora): antes de criar ou enviar qualquer coisa no Bling, o CNPJ é conferido de novo. Se não bater, a nota para antes de existir, com a mensagem dizendo de qual CNPJ é o Bling conectado e o que fazer; o suporte vê em Admin › Problemas.

Um Bling sem CNPJ cadastrado conta como de outra empresa. Quem vende com CPF não muda: já não conecta o Bling.

**Por quê:** hoje a nota sai de verdade na SEFAZ no nome da empresa errada e só depois o erro aparece (item D1 da auditoria de lógica de 04/12). A conferência na conexão evita o erro de cara; a de antes da nota pega quem já está conectado errado e quem mudar o CNPJ depois.

**Como:** o CNPJ vem de `GET /empresas/me/dados-basicos` (OpenAPI oficial do Bling, `EmpresasDadosBasicosDTO.cnpj`, formatado como `12.345.657/8910-11`), comparado só pelos números. Sem dado novo no banco: a conferência antes da nota lê o Bling na hora. O CNPJ não vai para os registros do servidor.

**Quem decidiu:** Guilherme, 05/12/2026, entre conferir só na conexão, só antes da nota ou nos dois: "pode fazer a opção C".

**Descartado:** só na conexão (não protege quem já está conectado errado); só antes da nota (deixa conectar errado e a pessoa só descobre na primeira venda); mostrar na tela de Integrações a empresa conectada (pede guardar um dado novo; fica para depois).
