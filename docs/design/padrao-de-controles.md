# Padrão de controles (botões, seletores, filtros)

Todo controle clicável do app segue este padrão. Tela nova ou ajuste em tela existente: use os componentes abaixo, nunca uma classe própria que imite um botão.

## Botões

- Sempre `Button` de `@/components/ui/button`. Quando o elemento não pode ser um `Button` (um `Link` solto, um `DropdownMenuTrigger`, um `PopoverTrigger`), use `buttonVariants({ variant, size })` no `className`. Nada de `rounded-full`, `h-10`, `border border-border` escritos à mão para parecer botão.
- **Formato:** cantos `rounded-xl`. Altura padrão 44px (`h-11`, a mesma da busca e dos campos). `sm` = 36px (`rounded-[0.625rem]`), `xs` = 28px (`rounded-lg`).
- **Variantes:**
  - `default` (verde): a ação principal da tela. **Uma por tela.** Vale também para "Salvar" de formulários e para avisos fixos no topo (contrato, conta): se a tela já tem uma ação principal, eles usam `secondary`. Tela de ajustes com vários cartões, cada um com seu "Salvar": todos `secondary`.
  - `secondary` / `outline` (cinza, sem borda): todo o resto (Filtros, Ordenar, Baixar, Ver extrato, Trocar…). `outline` e `secondary` têm o mesmo visual.
  - `ghost`: ação terciária, ícone sozinho, voltar.
  - `destructive`: excluir, desligar, cancelar algo pago.
  - `link`: só dentro de texto corrido.
- **Texto:** começa por verbo ("Registrar venda manual", "Ver extrato"), sem ponto final.
- **Ícone:** o da ação, à esquerda; seta (`ArrowRightIcon`) à direita só quando o botão leva a outra página.

## Linha de controles

- Tela com lista ou gráfico tem **uma** linha de controles: busca à esquerda (ocupa o espaço); à direita, período, Filtros, Ordenar, Baixar e, por último, a ação da tela. Use `ListToolbar` (`search`, filhos e `action`) de `@/components/data/list-toolbar`.
- A ação da tela fica nessa linha, não solta ao lado do título. O `PageHeader` só leva `actions` quando a tela não tem linha de controles (página de detalhe, formulário).
- Opções que não cabem na linha vão para dentro de "Filtros" (`FilterPanel`) ou "Ordenar" (`SortMenu`), não para uma segunda linha de selects e chips.

## Seletores

- Escolha numa lista (loja, estado, categoria): `Select` / `SelectTrigger` de `@/components/ui/select`. Tem a cara de campo: 44px, `rounded-xl`, borda de campo.
- Período: `PeriodFilters` de `@/components/reports/period-filters` (um botão "30 dias" que abre o menu).
- Poucas opções sempre à vista (2 a 5, como Tudo / Receita / Lucro): segmento com fundo cinza (`bg-muted`), `rounded-xl` (ou `rounded-[0.625rem]` em 36px), sem borda. A opção marcada usa `bg-selected text-selected-foreground`. Para chips de filtro, use `ChoiceChips` de `@/components/data/choice-chips`.
- Liga/desliga: `Switch`. Marcar itens: `Checkbox`.

## Continuam redondos (`rounded-full`)

Avatar, bolinha de status, contador (badge), o trilho e a bolinha do `Switch`, e o número de etapa. Nada que seja botão, seletor ou chip clicável.
