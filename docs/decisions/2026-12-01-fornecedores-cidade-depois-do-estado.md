# 2026-12-01: em Fornecedores, a cidade vem depois do estado

No painel "Filtros" da tela Fornecedores (revendedor), a lista de cidades seguia o estado já aplicado, e não o escolhido no painel, então Estado e Cidade pareciam dois filtros de lugar sem relação. O plano de 14/10 (`docs/reviews/2026-10-14-cpf-fornecedor-por-loja.md`, etapa 5) pede os dois filtros. Decisão do Guilherme em 01/12/2026: "Volta a Cidade consertada" (depois de ter pedido, no mesmo dia, para manter só o estado).

- **Como fica:** Estado e Cidade são duas listas suspensas iguais, sempre à vista. Com "Todo o Brasil", a Cidade fica travada com "Escolha um estado primeiro"; ao escolher um estado, ela destrava com as cidades dele, na hora, antes de "Ver resultados". Guilherme em 01/12/2026: "Sim, sempre visível" e "Faz o de cidades igual o filtro de estados" (a Cidade escondida até escolher o estado não era encontrada).
- **Todas as cidades do estado:** a lista é a do IBGE (a mesma do cadastro de endereço), não só as cidades com fornecedor. Guilherme em 01/12/2026: "Habilite o filtro mesmo que n tenha fornecedor naquela cidade ou estado". Sem fornecedor ali, a lista mostra "Nenhum fornecedor com esses filtros".
- **Troca de estado:** uma cidade de outro estado volta para "Todas as cidades" e não é aplicada.
- **Descartado:** só o estado (sai do plano de 14/10) e um campo único "Onde fica" com estados e cidades (lista comprida).
