# 2026-12-07: Quem bate o teto de e-mails de cadastro fica sabendo, e a equipe também

**Decisão:** o teto de 10 e-mails de cadastro por endereço por dia continua igual (decisão de 20/11/2026, `2026-11-20-teto-de-emails.md`), mas a pessoa travada vê a verdade na tela e a equipe vê quem é. Guilherme, 07/12/2026, depois do caso em produção: "faz a opção A".

## Por quê

Em 07/12/2026 uma pessoa com conta ainda não confirmada gastou os 10 e-mails do dia, tentou se cadastrar de novo e tocou em "Reenviar e-mail". As telas diziam "Enviamos um link" e "tente de novo em instantes", mas nada saía até o dia seguinte. O alerta em Problemas não dizia quem era, e só saía para a primeira pessoa travada no dia.

## O que mudou

- **Tela de entrar** (a senha já foi conferida): o aviso diz o que aconteceu com o link: mandado agora, mandado há menos de 1 minuto, teto do dia atingido ou falha no envio.
- **Botão "Reenviar e-mail"** (cadastro, entrar, configuração inicial, perfil): espera 1 minuto depois de cada link, com a contagem no botão. Ao bater o teto, o botão dá lugar ao aviso "Hoje já mandamos o máximo de e-mails para…", que diz onde procurar os links que já saíram (valem 24 horas) e que amanhã dá para pedir outro.
- **Cadastro repetido com conta ainda não confirmada:** recebe de novo o link de confirmação, e não mais o "Você já tem uma conta", que levava a um login que pedia o link de qualquer jeito.
- **Problemas:** o teto de uma pessoa tem título próprio ("Um cliente parou de receber e-mails hoje"), o link para a ficha do cliente e uma linha por pessoa, uma vez por dia. O texto diz o que fazer: abrir a ficha e tocar em "Confirmar e-mail". O teto do site inteiro ficou com o título "O limite diário de e-mails do site acabou". Os registros continuam sem o endereço (levam o id da conta).
- A tela "Confira seu e-mail" dizia "o link vale por 1 hora"; agora diz 24 horas, como o e-mail.

## O que isso revela (aceito)

A decisão de 20/11 mantinha as telas sem senha sempre dizendo "confira o seu e-mail", para não revelar se um endereço tem conta. Agora o botão "Reenviar e-mail" (que não pede senha) avisa quando o teto foi atingido, e isso só acontece com conta ainda não confirmada. Quem pedir mais de 10 links para um endereço descobre que ali existe um cadastro não confirmado, e o dono do e-mail recebe os 10 e-mails. Endereço sem conta e conta já confirmada continuam iguais. Foi aceito porque a pessoa travada sem saber virava venda perdida e chamado no suporte.

## Descartado

- **Subir o teto:** só adia o problema.
- **Tirar o teto dos e-mails de cadastro:** é o que impede alguém de usar o site para mandar e-mails sem parar a um endereço.
