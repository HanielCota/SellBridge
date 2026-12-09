# 2026-12-07: E-mail de aviso volta, desligado por padrão

**Decisão:** todo aviso do lojista e do fornecedor volta a ter a chave de E-mail nas preferências de notificação, desligada por padrão. Só recebe por e-mail quem liga a chave daquele aviso. Guilherme, 07/12/2026: "coloca de volta o email mas deixa por desativado por padrão a pessoa tem que ir por desaivar"; 08/12/2026: "vem desativado por conta por padrão a pessoa tem que abrir e habilitar nas configs pra receber quais ela quer".

## Como fica

- Substitui o "só no sino" de 30/11 e 02/12/2026. O sino continua igual.
- As escolhas de e-mail salvas antes disso são apagadas uma vez (migração), para ninguém voltar a receber e-mail sem ter pedido de novo.
- O e-mail usa o mesmo título, texto e botão do aviso no sino, no modelo com a marca (`renderActionEmail`).
- Ficam como estavam: cadastro, senha, convite, o e-mail do fornecedor sem painel e os avisos só da equipe (chamado novo, pedido parado sem conta de recebimento), que não aparecem na tela.

## O teto diário

Os avisos usam a cota "todo o resto" (`docs/decisions/2026-11-20-teto-de-emails.md`), contada à parte do cadastro e do acesso. Se ela acabar, o aviso fica no sino e o e-mail sai depois da virada do dia; cadastro e senha não são afetados. O limite do plano do provedor de e-mail não foi conferido e fica com o Guilherme.

## Descartado

- Um e-mail de resumo por dia no lugar de um por aviso: mais trabalho para pouco ganho com o e-mail desligado por padrão.
- Parar os avisos quando o teto estiver perto do fim: a cota separada já protege o cadastro e a senha.
