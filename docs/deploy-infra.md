# Notas de deploy da infraestrutura

## Migration 0023 em banco antigo (loja viva em duas contas)

A 0023 cria `store_connections_live_shop_idx`: uma loja do marketplace só pode estar viva
(status diferente de `disconnected`) em uma conta. Um banco antigo em que duas contas
conectaram a mesma loja não conseguia criar o índice e a migração parava.

A 0023 agora limpa esses casos antes de criar o índice:

- fica viva a conexão mais recente (`connected_at`, com desempate pelo `id`), qualquer que seja
  o status dela (uma conexão `expired` mais nova vence uma `connected` mais antiga);
- as outras passam a `disconnected`, sem tokens (como o "Desconectar" do app), com um
  `last_error` que explica o motivo. Esse texto só aparece no banco: a loja some da tela
  "Lojas" da conta que a perdeu, então avise o dono antes (consulta abaixo);
- se ele tentar conectar de novo, o app recusa enquanto a outra conta estiver com a loja
  (mensagem de conflito do item 03).

Bancos que já aplicaram a 0023 não são afetados: o migrador só roda migrations com `when`
posterior à última aplicada. Um banco em que a 0023 falhou ficou sem ela (a transação foi
desfeita) e a aplica de novo no próximo deploy.

Antes do deploy, para saber quem será afetado:

```sql
select marketplace, external_shop_id, array_agg(tenant_id order by connected_at desc) as tenants
from store_connections
where status <> 'disconnected'
group by marketplace, external_shop_id
having count(*) > 1;
```

## Alertas de erro (item 32.a)

- Variável `ALERT_WEBHOOK_URL` (só HTTPS), no web e no worker. Vazia, os alertas ficam
  desligados.
- Cada log de nível `error` vira uma mensagem `[SellBridge web|worker] erro: <evento>` com a
  linha do log, já sem dados pessoais (mesma redação do `logger`), cortada em 1900 caracteres.
- A mesma falha (mesmo evento, mesma coisa pelo `problemKey` e mesmo motivo, como na página
  Problemas) alerta uma vez quando começa, manda no máximo um lembrete por dia ("ainda com erro",
  desde quando e quantas vezes) e um "voltou a funcionar" depois de 2 horas sem repetir (só se
  repetiu ao menos uma vez). Outro motivo na mesma loja alerta na hora. Um mesmo evento e fila
  abre no máximo 5 alertas novos a cada 5 minutos. A memória fica no processo: depois de um
  deploy, uma falha que continua alerta uma vez de novo (decisão `docs/decisions/2026-12-02-alerta-repetido.md`).
- O corpo tem `text` (Slack, Google Chat) e `content` (Discord). Timeout de 3 s, sem nova
  tentativa; falha no envio vira um log `warn` `alerts.delivery_failed`, nunca outro alerta.

## Histórico de registros (Admin → Problemas → Registros)

- O site e o robô guardam todo log de informação, aviso e erro na tabela `server_logs`
  (migração 0127), por 7 dias e até 300 MB. Decisão em
  `docs/decisions/2026-12-01-registros-do-servidor.md`.
- Nenhuma variável nova. A versão de cada registro vem do argumento de build `SOURCE_COMMIT`
  que o Coolify já passa: o site já o usava (`VITE_BUILD_ID`), e o Dockerfile agora o grava
  também no robô. Sem ele, a versão aparece como "development".
- A limpeza roda no robô de hora em hora (fila `server-log-retention`). Perto do teto (80%), sai
  um erro `server_logs.near_cap` pelo alerta acima, no máximo um por dia.
- Se o banco não aceitar a gravação, o site e o robô seguem normais: o lote se perde e sai uma
  linha `server_logs.write_failed` no stderr, no máximo uma por minuto.

## Health checks (item 32.d)

| Processo | Rota                                       | 503 quando                                     | Corpo                                                                    |
| -------- | ------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------ |
| Web      | `GET /api/health`                          | o Postgres não responde                        | `{ status: ok \| degraded \| unavailable, checks: { database, redis } }` |
| Worker   | `GET /health` (porta `WORKER_HEALTH_PORT`) | o worker parou ou o Redis não responde ao PING | `{ status, checks: { worker, redis } }`                                  |

- No web, o Redis fora deixa o status `degraded` com 200: reiniciar o container não traz o
  Redis de volta, e as telas continuam funcionando (publicações e sincronizações esperam).
- No worker, o Redis fora é 503: sem ele nenhum job roda, e reiniciar refaz a conexão.
- Cada checagem tem prazo de 2 s (abaixo do timeout de 5 s do healthcheck). Uma checagem
  crítica que falha registra `error` `health.check_failed` (vira alerta, item 32.a); uma não
  crítica, `warn`.
- Configure o healthcheck do container do worker com `WORKER_HEALTH_PORT` (por exemplo 3001)
  e `wget -q -O /dev/null http://127.0.0.1:3001/health`.

## Backup e restore do Postgres (item 32.b, fase 2)

Fora do MVP: ainda não há rotina automática nem restore testado. Até lá, no deploy:

- Ative o backup agendado do banco no painel (Coolify: "Scheduled Backups" do recurso
  Postgres), diário, com retenção de pelo menos 7 dias e destino fora do servidor (S3/R2).
- Backup manual antes de cada deploy com migration:

  ```bash
  pg_dump --format=custom --no-owner --dbname "$DATABASE_URL" --file sellbridge-$(date +%F-%H%M).dump
  ```

- Restore em um banco novo (nunca por cima do banco em uso), conferindo antes de apontar o app:

  ```bash
  createdb sellbridge_restore
  pg_restore --no-owner --dbname postgres://.../sellbridge_restore sellbridge-AAAA-MM-DD-HHMM.dump
  ```

- O dump tem CPF, nome completo e endereços dos compradores: guarde-o criptografado e com
  acesso restrito, e apague as cópias locais depois do uso.
- Os anexos e fotos (`UPLOADS_DIR`, volume `/data/uploads`) não estão no dump: o volume
  precisa de backup próprio até o item 32.c.

**Fase 2:** script de backup com verificação (`pg_restore --list`), um restore de verdade
cronometrado num banco descartável e o registro do resultado aqui.

## Arquivos em S3/R2 (item 32.c, fase 2)

Hoje os arquivos (anexos do suporte, avatar) vão para o disco local, em `UPLOADS_DIR`, pelo
`FileStorage` de `apps/web/src/lib/server/storage.ts` (`put`, `get`, `delete` por chave).

- Em produção com um só container, monte `UPLOADS_DIR` num volume persistente (`/data/uploads`)
  e inclua esse volume no backup.
- Com mais de um container do web, o disco local não serve: cada um veria só os próprios
  arquivos. Até o adapter S3/R2, rode um container só.

**Fase 2:** um `createS3FileStorage` com a mesma interface, escolhido por variável
(`FILE_STORAGE=s3`, bucket, endpoint e chaves validados com Zod), timeout em cada chamada e
script de cópia dos arquivos do volume para o bucket.
