# 2026-12-07: Pedido de espera do Asaas e releitura de hora em hora

## O que foi decidido

- Quando o Asaas pede para esperar (resposta 429, ou um 400 com "excesso de consultas"), o SellBridge trata como espera, não como recusa: nada foi feito no Asaas e a mesma chamada funciona depois.
  - Se o Asaas avisar uma espera de até 5 segundos (`RateLimit-Reset` ou `Retry-After`), a chamada é enviada mais uma vez, uma só.
  - Na cobrança da revendedora, o Problemas mostra "o Asaas pediu para esperar, nada foi cobrado" e qual consulta bateu no limite.
  - Cartão não aparece como "o banco recusou", e devolução não fica marcada como recusada: ela é pedida de novo na rodada seguinte.
- O robô de pagamentos do Asaas (a cada 5 minutos) só relê no Asaas um envio guardado ou sem pagar se ele não foi lido na última hora. Exceções: cobrança criada na última hora (é lida a cada rodada) e pagamento guardado com decisão da equipe depois da última leitura.
- Quando a conta de um fornecedor pede para esperar, o robô deixa os outros envios desse fornecedor para a próxima rodada.

## Por quê

Em 07/12/2026, às 11:28, o Asaas recusou a cobrança do pedido 2612078R3EQ6YX com "Serviço temporariamente indisponível devido a excesso de consultas", como 400. O SellBridge tratava todo 400 como recusa definitiva. O robô relia cada envio guardado ou sem pagar a cada 5 minutos, mesmo os lidos minutos antes (144 leituras por envio em 12 horas). A documentação do Asaas fala em 25 mil consultas a cada 12 horas e 50 consultas simultâneas (docs.asaas.com, requisições bloqueadas por ausência de controle de limites, lido em 07/12/2026).

Se um aviso do Asaas se perder, o SellBridge pode levar até uma hora para ver o pagamento, em vez de 5 minutos. A volta da revendedora pela tela do pedido continua conferindo na hora.

## Quem decidiu

Guilherme, em 07/12/2026: "Plano A completo".

## O que foi descartado

- **Só corrigir o aviso e tentar de novo (plano B).** O robô continuaria consultando demais, e a falha poderia voltar.
- **Tentar de novo sem o Asaas dizer quanto esperar.** A documentação manda não repetir na hora, e a cota de 12 horas não volta em segundos.
