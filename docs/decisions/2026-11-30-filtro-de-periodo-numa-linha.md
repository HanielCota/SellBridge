# 2026-11-30: filtro de período numa linha só, no padrão do Financeiro

Na Visão geral, ao escolher "Escolher datas", o botão com as datas aparecia numa segunda linha, embaixo do seletor de período, e desalinhava o cabeçalho. Foi corrigido seguindo o filtro do Financeiro (`/financeiro`, `/financeiro/extrato`). Decisão do Guilherme em 30/11/2026: "Entendi vamos manter esse padrão nos filtros pode ser?".

- **Como fica em toda tela com filtro de período:** o período, o botão das datas escolhidas (quando houver) e a loja ficam na mesma linha, nessa ordem, com o visual dos outros botões de filtro (cinza, 44 px de altura, cantos arredondados, como "Filtros" e "Baixar").
- **Sem espaço:** a linha de filtros desce inteira para baixo do título, alinhada à direita. Ela não se parte em duas e não espreme o título.
- **Onde já vale:** Visão geral e as telas que usam o filtro comum (`components/reports/period-filters.tsx`): Financeiro, Extrato, Pedidos e Vendas do fornecedor, Avaliações e Desempenho do suporte da equipe, Envios. Tela nova com período usa esse mesmo filtro.
- **Descartado:** as datas numa linha própria embaixo do seletor (como estava na Visão geral).
