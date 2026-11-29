# Administração: o novo layout

A área da equipe ("Administração", rotas `/admin/**`) é um console de trabalho: mais denso e calmo que as telas de cliente. Toda aba é montada com os blocos de `apps/web/src/components/admin-console` (importe de `@/components/admin-console`), estilizados em `apps/web/src/styles/admin-console.css`. Os controles seguem [padrao-de-controles.md](padrao-de-controles.md).

## Blocos

| Bloco                            | Para quê                                                                                                                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AdminPage`                      | Toda página. Cabeçalho único: `back` (só em detalhe), `title` (28px), `description` (uma linha), `actions` (só sem linha de controles), `tabs`. O grupo do menu não se repete acima do título: a trilha no topo já mostra.                                                                              |
| `AdminTabs`                      | Filas e status da página (Atrasados, Em aberto…), como barra de abas sublinhada que fecha o cabeçalho (rola de lado no celular, com a aba aberta à vista). Cada aba é um link (a visão fica no endereço). **Não repita o submenu da barra lateral**: se a visão já é um item do menu, ela não vira aba. |
| `AdminStats`                     | Os números-chave da página numa fileira de cartões (um número por cartão, bolinha de tom quando pede atenção). Cartão com `to` abre a lista que ele conta e mostra uma seta ao passar o mouse. No máximo 4–5 números.                                                                                   |
| `AdminPanel`                     | Todo bloco de conteúdo: título, `count`, `actions` do próprio bloco, corpo. `flush` para tabela ou lista de linhas que vai de borda a borda.                                                                                                                                                            |
| `AdminRows`                      | Lista de linhas dentro de um `AdminPanel flush`, com linha fina entre itens.                                                                                                                                                                                                                            |
| `AdminStatus`                    | Todo status (pílula suave com bolinha e palavra). Tons: `success`, `warning`, `danger`, `info`, `neutral`.                                                                                                                                                                                              |
| `AdminFacts`                     | Pares rótulo/valor (e-mail, plano, cidade). 1 coluna no trilho lateral, 2–3 num painel largo.                                                                                                                                                                                                           |
| `AdminDetailLayout`              | Página de detalhe: `main` (o trabalho) à esquerda, `aside` (fatos do registro) num trilho fixo à direita.                                                                                                                                                                                               |
| `AdminGrid`                      | Painéis lado a lado (2 ou 3 colunas) que viram uma coluna em tela estreita.                                                                                                                                                                                                                             |
| `AdminSections` / `AdminSection` | Página de ajustes: um assunto por seção, título e uma linha à esquerda (fixos ao rolar) e os painéis empilhados à direita; seções separadas por linha fina.                                                                                                                                             |

Também valem os componentes gerais: `ListToolbar` / `FilterPanel` / `SortMenu` (linha de controles), `DataTable` (tabelas), `Button`, `Select`, `EmptyState`, `ErrorState`, `Skeleton`, `ConfirmDialog`.

## Receitas de página

**Lista** (Clientes, Fornecedores, Chamados, Problemas, Auditoria, Produtos, Envios, Avaliações):

```
AdminPage title description tabs?
  AdminStats?            (só se os números ajudam a decidir o que fazer primeiro)
  ListToolbar            (busca · filtros · ordenar · baixar · ação principal no fim)
  AdminPanel flush       (DataTable ou AdminRows; paginação no rodapé do painel)
```

**Detalhe** (cliente, fornecedor, chamado, problema, produto em análise):

```
AdminPage back title={nome + AdminStatus} description={1 linha de contexto} actions={ações do registro}
  AdminDetailLayout
    aside: AdminPanel "Resumo" com AdminFacts; painéis curtos (contato, plano)
    main:  AdminPanel por assunto (o que precisa de ação primeiro, histórico por último)
```

**Ajustes** (Configurações):

```
AdminPage title description
  AdminSections
    AdminSection title description   (um assunto: Recebimento, Cadastro e contratos, Prazos)
      AdminPanel por regra, cada um com seu "Salvar"
```

**Painel / relatório** (Desempenho do suporte, Relatório):

```
AdminPage title description tabs?
  linha de controles (período, baixar)
  AdminStats
  AdminGrid de AdminPanel
```

## Regras

- **Uma ação principal (verde) por tela.** O resto é `secondary` ou fica num menu "Mais ações".
- **Nada solto entre blocos.** Avisos vão dentro do painel a que se referem, ou num `Alert` logo abaixo do cabeçalho, nunca como parágrafo avulso.
- **O que precisa de ação vem primeiro**; histórico, auditoria e regras por último.
- **Status sempre com `AdminStatus`.** Nada de cor solta em texto para dizer estado.
- **Números com `tabular-nums`**; datas curtas ("16 de out.") e relativas quando recentes.
- **Uma página, um trabalho.** Ficha (detalhe) com mais de 4 assuntos na coluna principal vira **seções** com `AdminTabs` sob o título (`?secao=` no endereço): a primeira é "Visão geral" (o que precisa de ação e os números do registro); cada outra seção faz uma coisa só (Produtos, Conta, Histórico…). O trilho de fatos (`aside`) fica igual em todas as seções.
- **Nada aparece duas vezes.** Se a visão já é item do menu lateral, não vira aba; se um número já está no trilho de fatos, não repete no painel; o nome do registro aparece só no título.
- **Sem cartões dentro de cartões.** Dentro de um `AdminPanel`, separe com espaço ou `AdminRows`, não com outra superfície.
- **Textos** seguem `docs/GLOSSARIO-UX.md` (Cliente, Equipe; nunca "admin"/"staff" na tela).
