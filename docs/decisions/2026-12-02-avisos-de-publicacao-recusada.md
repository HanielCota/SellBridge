# 2026-12-02: Avisos nas notificações, e-mail só para quem não as vê

**Decisão:** todo aviso vai para as notificações do site. O e-mail fica só para o que não tem como chegar nas notificações: a conta e o acesso de quem ainda não entrou, e o fornecedor sem painel. Guilherme, 02/12/2026: "deixa so os emails essenciais tudo coloca no sino e o que não da pra colocar no sino bota no email e me lista aqui antes", e, sobre a lista: "Continua assim então".

## Por quê

Em 01/12, por volta das 03:00 UTC, o Resend recusou 22 e-mails seguidos (429, envio rápido demais). Era a virada do teto diário (`2026-11-20-teto-de-emails.md`): os avisos guardados pelo teto do dia anterior acordaram todos juntos e o worker manda até 25 de uma vez, enquanto o Resend aceita poucos por segundo. Um e-mail de cadastro mandado no mesmo segundo também foi recusado e, no site, não era tentado de novo. Os avisos de "Publicação recusada" já tinham saído do e-mail no PR #443 (01/12, à tarde); os da rajada eram os que já estavam na fila.

Na mesma época, uma publicação recusada não apareceu nas notificações: o painel listava só as 10 recusas mais novas, uma por linha, e uma publicação em massa com mais recusas empurrava as outras para fora.

## O que fica por e-mail

- Conta e acesso: confirmar o e-mail no cadastro, "você já tem conta", nova senha, convite para a equipe, aviso de que a equipe trocou o e-mail da conta (vai para o endereço antigo) e o código para assinar o contrato.
- Fornecedor sem painel, que não tem conta nem notificações: pedido encaminhado, mensagem da loja num pedido, convite para ativar o painel e problema no cadastro marcado pela equipe. Quem tem painel já recebe esses avisos só nas notificações.

## O que mudou

- **Saem do e-mail** (ficam nas notificações): loja desconectada, problema na entrega, reclamação no marketplace e pedido esperando a conta de recebimento do fornecedor. Nenhum aviso do lojista vai mais por e-mail, nem para quem tinha ligado a opção.
- **Fila antiga:** um e-mail de aviso que já estava na fila quando o tipo saiu do e-mail fecha como "pulado" e não sai.
- **429 do Resend:** o envio espera o `retry-after` (no máximo 5 s, com um pouco de variação para os envios se espalharem) e tenta mais duas vezes. Só depois disso desiste, como antes. A tentativa não conta de novo no teto diário. Vale para todo e-mail, inclusive o de cadastro.
- **Publicação recusada nas notificações:** uma entrada por loja. Uma recusa sozinha aparece como antes ("Publicação recusada: Vestido floral"). Várias na mesma loja viram uma entrada só: "Publicação recusada: 12 produtos em Loja Azul", com o motivo mais comum e quantas vezes ele aparece. A contagem inclui todas as recusas da loja, sem o limite de 10.

## Descartado

- **Juntar as recusas num e-mail só** (era o plano inicial): sem e-mail de recusa, não há o que juntar.
- **Limitar o worker a um e-mail por segundo:** com os avisos fora do e-mail, a fila de avisos quase não manda e-mail; a nova tentativa curta no próprio envio cobre também o site e o encaminhamento ao fornecedor.
- **Mensagem por WhatsApp ou SMS ao fornecedor sem painel:** cobrada por mensagem e com conta e aprovação à parte; fica para depois, se o e-mail do fornecedor virar problema.

## Pendente fora deste trabalho

Textos de tela que ainda prometem e-mail ao lojista (estão no redesenho de outra conversa): a frase "Escolha onde receber cada aviso: no sino ou por e-mail." em Configurações (já corrigido no redesenho, junto com o nome do painel, que passa a ser "Notificações"), a coluna "E-mail" das preferências (agora sempre sem opção para o lojista) e "A resposta chega por e-mail" no suporte.
