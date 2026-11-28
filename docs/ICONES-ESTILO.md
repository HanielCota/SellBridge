# Estilo dos ícones

Biblioteca única: **Phosphor** (`@phosphor-icons/react`). Os padrões (peso `regular`, tamanho `1em`, cor `currentColor`) ficam em `apps/web/src/components/icons/icon-defaults.tsx`, aplicados na raiz do app.

Complementa o [PLANO-UX-ICONES.md](PLANO-UX-ICONES.md): ícone sempre com o texto da função, um ícone por item, mesma função com o mesmo ícone (via `components/icons/action-icons.ts`).

## Peso

| Peso      | Quando usar                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------ |
| `regular` | Padrão. Não precisa escrever `weight`.                                                           |
| `fill`    | Estado ativo ou selecionado (aba, estrela marcada, tema escolhido) e status sólido (alerta, ok). |
| `light`   | Ícone de exibição grande: estados vazios, telas de sucesso, áreas de soltar arquivo.             |
| `bold`    | Só em marcas funcionais (check, x, +, −, setas de caret, três pontos) ou ícones de até 14 px.    |
| `duotone` | Proibido.                                                                                        |
| `thin`    | Proibido.                                                                                        |

`pnpm check:icons` confere essas regras no pre-commit e na CI.

## Tamanho e cor

- Tamanho acompanha o texto: `size-4` com texto de 14 px, `size-5` com 16 px. Estados vazios: `size-8`.
- Cor herdada do texto. Cor própria só quando carrega sentido: verde para concluído, âmbar para atenção, vermelho para erro.

## O que evitar

- Ícone dentro de bolinha ou quadrado colorido só para enfeitar. O fundo colorido é aceito apenas nas linhas de "Precisa de você", onde o tom (perigo, atenção, informação) é a mensagem, e em miniaturas que representam uma coisa (aparelho, loja, forma de pagamento).
- Ícones "mágicos" (brilhos, varinha, foguete, raio) para dizer "novo", "rápido" ou "inteligente".
- Emoji no lugar de ícone.
- Pesos diferentes misturados na mesma tela.

## Tudo em dia

Para a mensagem de "nada pendente", use `AllClear` (`components/feedback/all-clear.tsx`): ícone verde solto, sem círculo atrás.
