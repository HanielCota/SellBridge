# Registro de decisões

> **Histórico até 2026-11-18.** As decisões novas ficam em [`docs/decisions/`](decisions/README.md), uma por arquivo. Não acrescente entradas aqui.

## 2026-10-08: Prettier no lugar do Oxfmt

Oxfmt está em 0.72 (beta, pré-1.0). Pela regra do projeto, usamos Prettier até o Oxfmt estabilizar.

## 2026-10-08: lefthook para hooks de git

Um binário só, roda comandos em paralelo e dispensa husky + lint-staged.

## 2026-10-08: Tenant = organization do Better Auth

Plugin organization; uma organização criada automaticamente por usuário no MVP.

## 2026-10-08: Cálculo de lucro

Lucro por item = preço de venda − custo do fornecedor − taxa do marketplace − ajustes (devolução/reembolso). Taxa da plataforma configurável, inicialmente 0. Todos os valores em centavos (inteiros).

## 2026-10-08: Região

UF + cidade derivadas do CEP. BrasilAPI como provedor principal, ViaCEP como fallback, cache em Postgres. Fornecedor aparece se cobre a UF ou a cidade.

## 2026-10-08: Armazenamento de anexos

Interface `FileStorage`; implementação em disco local no desenvolvimento. S3/R2 depois.

## 2026-10-08: Criptografia de tokens

AES-256-GCM com chave em `TOKEN_ENCRYPTION_KEY`.

## 2026-10-08: TypeScript 7 e lint type-aware

O lint type-aware do Oxlint (oxlint-tsgolint) exige TypeScript 7. Tentaremos TS 7; se for incompatível com TanStack Start/Drizzle, voltamos para TS 5.x e deixamos o type-aware desligado.

## 2026-10-08: Fluxo de git

Commits direto na `main` (pedido do usuário).

## 2026-10-08: Revisão das decisões ao iniciar a Fase 0

- TypeScript 7 confirmado: `tsc --noEmit` (TS 7.0.2) funciona com TanStack Start, Drizzle e Better Auth. Lint type-aware ligado via `oxlint-tsgolint` (`options.typeAware` no `.oxlintrc.json`).
- pnpm 12: scripts de build de dependências ficam bloqueados por padrão; liberados explicitamente em `allowBuilds` no `pnpm-workspace.yaml` (`esbuild`, `lefthook`).
- Drizzle 0.45 (estável) em vez do 1.0 RC que a documentação atual sugere. Migraremos quando o 1.0 sair do RC.
- Validador das server functions: a versão instalada do TanStack Start usa `.inputValidator()` (a página "build from scratch" ainda mostra `.validator()`). Seguimos os tipos instalados.
- `.env` único na raiz, carregado por `loadRootEnvironmentFile()` (`process.loadEnvFile`) no web e no worker, e por `node --env-file-if-exists` nos scripts do `packages/database`.

## 2026-10-08: Papel de admin

Plugin `admin` do Better Auth. O e-mail listado em `ADMIN_EMAILS` recebe `role = "admin"` no cadastro (hook `databaseHooks.user.create.before`). Admin gerencia fornecedores e responde chamados.

Atualização (2026-10-11): o papel só vem com a posse do e-mail comprovada. No cadastro pelo Google, o provedor comprova e `user.create.before` já grava `admin`. No cadastro com senha, cada login de um e-mail de admin não verificado envia o link de confirmação (`session.create.after`). Quando o e-mail passa a verificado, pelo link ou por um login Google que vincula a conta, `user.update.after` promove a conta, apaga a senha e todas as sessões, e manda o link de redefinição. Confirmar o e-mail prova quem lê a caixa, não quem escolheu a senha: sem isso, quem cadastrasse primeiro um e-mail de admin herdaria o papel quando o dono clicasse no link. A migration `0007` rebaixa admins promovidos pela regra antiga sem e-mail verificado.

## 2026-10-08: Organização criada no cadastro

`databaseHooks.user.create.after` cria a organização do usuário e `databaseHooks.session.create.before` define `activeOrganizationId`. O `tenantMiddleware` das server functions exige essa organização e injeta `tenantId` no contexto.

## 2026-10-08: Taxa da plataforma

No MVP vem de `PLATFORM_FEE_BASIS_POINTS` (basis points, padrão 0) em vez de uma tabela `platform_settings`. Vira tabela quando houver tela de configuração.

**Substituída em 2026-11-17 (Guilherme: "Vamos de A então"):** a taxa do SellBridge é uma só, a do admin (`platform_settings.payment_fee_basis_points`, tela Configurações), e quem paga é o fornecedor: ela sai da parte dele em cada pagamento pelo Mercado Pago ou pelo Asaas, como já valia para o Asaas ("As taxas quem paga é o fornecedor", 15/11). O revendedor paga o valor do pedido, então prévias, Financeiro, relatórios, página do pedido e API pública não tiram taxa do SellBridge do lucro dele. `PLATFORM_FEE_BASIS_POINTS` saiu; o site avisa no log se ela, ou o nome antigo `PLATFORM_FEE_BPS`, ainda estiver definida. Pagamentos já feitos guardam a taxa com que foram cobrados, e o relatório de um mês fechado continua como foi guardado. Descartado: o revendedor pagar a taxa por cima do valor do fornecedor (mudaria o valor das cobranças no Mercado Pago e no Asaas e exigiria guardar a taxa em cada pedido). Em 2026-11-19 a taxa saiu também das contas compartilhadas (`computeOrderFinance`, `FeeSchedule`, o SQL dos relatórios): nenhuma delas recebe ou devolve taxa do SellBridge, a planilha do Financeiro perdeu a coluna "Taxa da plataforma" e a API pública mantém `platformFeeCents`, sempre 0. O valor da taxa no lançamento é 4%, definido no admin (Guilherme, 18/11).

## 2026-10-08: shadcn/ui

Preset `radix-nova` (Radix + Lucide). Componentes gerados em `src/components/ui/` são código vendorizado: ficam fora do Oxlint e do `check:no-else`, mas passam pelo typecheck estrito. Ajustes feitos para `exactOptionalPropertyTypes`: `dropdown-menu.tsx` (prop `checked`) e `sonner.tsx` (troca de `next-themes` pelo nosso `useTheme`).

## 2026-10-08: Identidade visual

Neutra e própria do SellBridge (paleta neutra do shadcn, modo claro/escuro). Sem relação com a identidade do Envio Velox.

## 2026-10-08: Limitação conhecida do `check:no-else`

O scanner ignora comentários, strings e template literals. Regex literais contendo aspas (ex.: `/"/`) podem confundi-lo; nesse caso, extraia a regex para `new RegExp("...")`.

## 2026-10-08: Testes E2E e hidratação

Em dev, o primeiro carregamento demora a hidratar. Os testes navegam com `gotoHydrated()` (espera `networkidle`) antes de interagir com formulários.

## 2026-10-08: Fluxo de git (atualização)

Commits locais na `main`. Push para o GitHub só após confirmação do usuário.

## 2026-10-08: Fase 1 (região e fornecedores)

- Fluxo do CEP: cache em `cep_cache` (TTL de 30 dias), depois BrasilAPI e, em seguida, ViaCEP. A BrasilAPI responde 404 tanto para CEP inexistente quanto quando os provedores dela falham; por isso um 404 é confirmado no ViaCEP antes de virar "CEP não encontrado". As respostas dos provedores passam por Zod.
- Visibilidade de fornecedores: um fornecedor aparece se `supplier_coverage` cobre a UF inteira (`city` nulo) ou a cidade do tenant (comparação sem diferenciar maiúsculas). Acessar catálogo ou produto fora da região resulta em `NotFoundError`.
- O filtro de preço do catálogo usa o custo do fornecedor (valor de atacado), em centavos na URL.
- Loaders sem bloqueio: os loaders aguardam os dados só no SSR (`prefetchOnServer`). Nas navegações do cliente, a URL muda na hora e o componente mostra seu próprio carregamento (`keepPreviousData`), em vez de travar a mudança de filtro.
- Sessão sem organização ativa: a sessão do cadastro pode nascer antes da organização. O `tenantMiddleware` cai para a primeira organização do usuário e a grava como ativa.
- Seeds: dados determinísticos (PRNG com semente fixa). `pnpm database:seed` é idempotente; `pnpm database:seed -- --reset` limpa o domínio e recria. Contas: `demo@sellbridge.local / demo12345` (Belo Horizonte, 2 lojas simuladas, cerca de 6 meses de pedidos) e `admin@sellbridge.local / admin12345`. As imagens de produto vêm do picsum.photos e os logos do DiceBear: são placeholders de desenvolvimento.
- As lojas da conta demo usam o marketplace `mock`, porque não há tokens reais.
- Os testes de integração do banco rodam contra o Postgres real (`fileParallelism: false`). O CI sobe o Postgres no job de checagens.

## 2026-10-08: Fase 2 (lojas e publicação)

- Interface única `MarketplaceConnector` (`packages/marketplaces`): autorização OAuth, troca de código, renovação de token, publicação, atualização de estoque/preço, pedidos e verificação de webhook. Web e worker só falam com marketplaces por ela.
- Conector mock determinístico: tela de consentimento própria (`/oauth/mock/autorizar`), tokens com validade de 6 h, publicação idempotente (o mesmo `idempotencyKey` gera o mesmo id externo) e gatilhos para testes: `[falha]` no título = recusa permanente, `[instavel]` = falha temporária, preço < R$ 5 = recusa, refresh token `mock-refresh-revoked` = loja expirada. Mercado Livre, Shopee e TikTok aparecem como "Em breve" até terem conector real.
- OAuth: `state` aleatório de uso único, gravado em `oauth_states` com tenant, marketplace e validade de 10 min. O callback só aceita o state do mesmo tenant e marketplace (proteção contra CSRF e replay). A tela de consentimento mock só redireciona para o nosso próprio callback (sem open redirect).
- Tokens criptografados em repouso com AES-256-GCM (IV aleatório + auth tag, formato `v1.iv.tag.dados`). Desconectar apaga os tokens.
- Fila de publicação (BullMQ 6): o web só produz jobs; o worker processa. 5 tentativas com backoff exponencial a partir de 5 s. Erros não recuperáveis (`retryable: false`, payload inválido, publicação de outro tenant, loja desconectada) usam `UnrecoverableError` e não são repetidos. Enquanto há tentativas, o destino fica "Na fila" com o motivo visível; na última, vira "Erro" com botão de reprocessar. Token revogado marca a loja como "Acesso expirado".
- Rate limit: token bucket por loja no worker (5 req/s) mais o limiter global da fila (20 jobs/s). As requisições HTTP aos marketplaces usam `fetchWithRetry` (retry em 408/425/429/5xx, respeita `Retry-After`, backoff exponencial com jitter).
- Renovação de tokens: job scheduler `refresh-expiring-tokens` a cada 10 min renova tokens que expiram nos próximos 30 min.
- Status em tempo quase real: a tabela de publicações faz polling a cada 2 s enquanto há itens "Na fila" ou "Publicando".
- Tabelas (TanStack Table 9): todas são dirigidas pelo servidor (paginação, filtros e ordenação nos search params), então usam `tableFeatures({})` sem features de cliente.
- Worker com health check opcional (`WORKER_HEALTH_PORT`), usado pelo Playwright para subir web + worker nos testes E2E.
- O lucro estimado no formulário de publicação usa taxa de 14% como referência; o valor real vem dos pedidos.

## 2026-10-08: Fase 3 (dashboard e financeiro)

- Fórmula de lucro por pedido (centavos): `receita − custo do fornecedor − taxa do marketplace − reembolsos + comissões` (a taxa da plataforma saiu em 2026-11-17: ver "2026-10-08: Taxa da plataforma"). Pedidos cancelados e devolvidos não geram receita, custo nem taxa (o produto volta ao fornecedor); o valor devolvido aparece em "Devoluções" só para visibilidade. A regra vive em `computeOrderFinance` (`packages/shared/src/domain/finance.ts`) e é repetida em SQL nos relatórios; um teste de integração compara as duas.
- "Comissões" são os ajustes do tipo `commission`: bônus pagos pelo fornecedor ao revendedor (somam ao lucro).
- Fuso horário: períodos e agrupamentos usam dias de Brasília (`America/Sao_Paulo`, UTC−3 fixo desde 2019). Um pedido às 23h30 conta no mesmo dia, não no seguinte em UTC.
- Comparação: os KPIs comparam com o período anterior de mesmo tamanho. Períodos maiores que 45 dias agrupam o gráfico por semana. Intervalo personalizado de até 366 dias; um intervalo inválido na URL cai para os últimos 30 dias, sem erro.
- Agregações no Postgres (CTE por pedido + `generate_series` para preencher dias sem venda). As linhas do banco passam por Zod antes de entrar no app.
- CSV no padrão do Excel brasileiro: `;` como separador, vírgula decimal, BOM UTF-8, datas no fuso de Brasília. Células de texto são protegidas contra injeção de fórmula (prefixo `'`); números são escritos crus. Limite de 20 mil linhas por exportação. A rota exige sessão e usa os mesmos filtros da tela.
- Código de servidor fora do bundle: server functions só têm o handler removido do cliente. Helpers comuns que usam `env`/banco ficam em `src/lib/server/` (ex.: `report-scope.ts`), nunca exportados de arquivos `*.functions.ts`.

## 2026-10-08: Fase 4 (suporte, Mercado Livre, webhooks e sincronização)

- Mercado Livre real atrás da mesma interface (`packages/marketplaces/src/mercado-livre`). Endpoints e campos conferidos na documentação oficial e resumidos em [docs/marketplaces/mercado-livre.md](marketplaces/mercado-livre.md). OAuth com PKCE (S256); o refresh token é de uso único e sempre substituído pelo novo. TODOs explícitos no código: modelo "User Products", atributos obrigatórios por categoria, idempotência de `POST /items` e semântica de `sale_fee`.
- Webhooks: a rota `POST /api/webhooks/:marketplace` valida a origem pelo conector, grava o evento bruto uma única vez (`unique (marketplace, external_event_id)`), enfileira e responde 200 imediatamente (o Mercado Livre exige resposta em 500 ms). Eventos inválidos são gravados para auditoria e respondidos com 401. O worker processa com até 5 tentativas; o `jobId` é o id do evento, então nunca há dois jobs para o mesmo evento.
- O Mercado Livre não assina notificações: aceitamos apenas o nosso `application_id` e o `user_id` de uma loja conectada, e o pedido é sempre buscado na API com o token da loja (o conteúdo do payload nunca é usado como dado). O mock usa HMAC-SHA256 (`x-mock-signature`).
- Pedidos vindos de marketplaces: upsert idempotente por `(loja, id externo)`. A primeira entrega cria pedido e itens (vinculando anúncio e custo do fornecedor pelo id externo do anúncio); as seguintes atualizam status, total e taxa. Itens de anúncios que não são nossos entram com custo zero para não perder receita.
- "Simular venda" (só lojas simuladas): gera um webhook assinado para o próprio endpoint, percorrendo o caminho real webhook → fila → worker → financeiro.
- Sincronização de estoque e preço: job a cada 15 min envia ao marketplace os anúncios publicados cujo estoque do fornecedor ou preço mudou desde o último envio (`synced_stock`, `synced_price_cents`).
- Suporte: anexos via `FileStorage` (disco local em `UPLOADS_DIR` no desenvolvimento), até 3 arquivos de 5 MB, tipo verificado pelo conteúdo (magic bytes de PNG, JPG, WEBP e PDF), nome sanitizado, chave sem dados do usuário e proteção contra path traversal. Download só pelo tenant dono ou admin, com `x-content-type-options: nosniff`. Resposta do revendedor reabre o chamado; resposta do admin marca "Respondido"; admin precisa reabrir um chamado encerrado para responder.
- Uploads multipart usam rotas HTTP (`/api/suporte/...`) em vez de server functions, com erros devolvidos como JSON `{ error }` e status HTTP derivado do código do `AppError`.
- Seed: as lojas simuladas da conta demo recebem tokens mock criptografados com `TOKEN_ENCRYPTION_KEY`, para que webhooks e sincronização funcionem também nelas.

## 2026-10-09: Padrões de código estritos

Aplicados os princípios descritos em [architecture.md](architecture.md) e reforçados pelo Oxlint: `max-lines-per-function` (60), `max-params` (4), `max-depth` (3), `max-nested-callbacks` (3), `id-length` (mínimo 2), `no-param-reassign`, `prefer-const`, `no-console`, `no-empty` e o plugin `promise` (`prefer-await-to-then`, `prefer-await-to-callbacks`).

- Erros por composição: as subclasses (`NotFoundError`, `MarketplaceError`...) viraram um único `AppError` com `code` e `details`, criado por fábricas. `instanceof` deu lugar a `hasErrorCode`/`isMarketplaceError`; a retentativa lê `details.retryable`.
- Nomes: `packages/db` virou `packages/database`; `env`, `db`, `deps`, `tx`, `ms`, `q`, `dir`, `fetchImpl` e `*Bps` foram escritos por extenso. `PLATFORM_FEE_BPS` virou `PLATFORM_FEE_BASIS_POINTS` (e `MOCK_LATENCY_MS` virou `MOCK_LATENCY_MILLISECONDS`); definir um nome antigo faz a inicialização falhar com a indicação do novo, em vez de ser ignorado em silêncio. Os scripts `db:*` viraram `database:*` (`db:up` virou `services:up`). Ficam como estão os nomes impostos por APIs externas (`q` do Mercado Livre, `deps` do TanStack Router, `env` do Playwright) e as colunas `*_enc` já migradas.
- "Sempre async" foi interpretado como "todo I/O é `async`/`await`, sem cadeias `.then()/.catch()`". Funções puras continuam síncronas.
- Overrides do lint ficam só por arquivo (o `.catch()` do Zod em `schemas/fallback.ts` e o tamanho dos blocos de teste). Nenhum comentário de desativação.
- Logger: escreve em `process.stdout`/`stderr`, respeita `LOG_LEVEL` (sem diferenciar maiúsculas) e mascara chaves sensíveis.
- Segredos fora do código: `MOCK_WEBHOOK_SECRET` deixou de ter padrão e é opcional. Sem ele, a loja simulada aparece como não configurada (produção só com marketplaces reais sobe normalmente). As senhas do seed vêm de `SEED_DEMO_PASSWORD`/`SEED_ADMIN_PASSWORD`, também lidas pelos testes E2E. O CI gera segredos efêmeros por execução.

## 2026-10-09: Build scripts de dependências

O pnpm 12 falha o `install` quando um pacote tem script de build não aprovado. Ficam liberados só `esbuild` e `lefthook`; o `msgpackr-extract` (acelerador nativo opcional do `msgpackr`, usado pelo BullMQ) fica explicitamente negado em `allowBuilds`: o fallback em JavaScript puro atende o volume do MVP e evita compilar código nativo no install.

## 2026-10-10: Score de fornecedor

Revendedores avaliam o fornecedor de cada pedido entregue (uma avaliação por pedido e fornecedor, tabela `supplier_reviews`). O score é global entre tenants, como a reputação de um marketplace, e os comentários aparecem sem identificar a loja. Regra pura em `@sellbridge/shared/supplier-score`, inspirada em:

- Mercado Livre: termômetro de 5 níveis (Crítico, Atenção, Regular, Bom, Excelente) sobre uma janela móvel de 90 dias e selo "Fornecedor destaque" (score ≥ 90, média ≥ 4,7 e pelo menos 30 pedidos finalizados).
- Amazon: estrelas de 1 a 5 divididas em positivas, neutras e negativas, e métricas operacionais com meta fixa (devolução até 3%, cancelamento até 2,5%).
- Shopee: marcações rápidas por aspecto (prazo, conformidade, embalagem, atendimento). Notas 4 e 5 oferecem elogios; notas de 1 a 3, reclamações.

Score (0–100) = estrelas convertidas para 0–100 (média bayesiana com 5 avaliações de 3,5 estrelas), menos uma penalidade operacional: cada métrica só tira pontos acima da meta, 5 pontos por múltiplo da meta excedido, até 15 por métrica (taxas suavizadas com 20 pedidos na metade da meta). Assim o nível sempre acompanha as estrelas exibidas e cancelamentos ou devoluções altos só puxam para baixo; o card mostra o motivo ("cancelamentos altos") e o selo de destaque exige as métricas dentro da meta. Com menos de 10 avaliações o fornecedor aparece como "Novo fornecedor". Só pedidos `delivered` dos últimos 60 dias podem ser avaliados ou ter a avaliação editada.

- Não há data de entrega nem de despacho nos pedidos, então atraso no envio fica só nas marcações das avaliações, não nas métricas.
- O seed atribui um perfil (`reputation`) a cada fornecedor, que define as estrelas e as taxas de cancelamento e devolução da conta demo.

## 2026-10-11: API pública v1

Integradores (ERPs, planilhas, sistemas próprios) passam a acessar os dados da organização por uma API REST. Guia de uso em [api.md](api.md); referência gerada em `/api/v1/docs`.

- **REST v1 dentro do `apps/web`.** As rotas ficam em `src/routes/api/v1` e reutilizam repositórios, regras e filas que o app já usa; um serviço separado duplicaria acesso a dados e deploy sem ganho no volume atual. Cada operação é descrita uma vez (`defineApiEndpoint`: escopo, schemas Zod de entrada e resposta, handler) e dessa descrição saem tanto a execução quanto o OpenAPI 3.1.
- **Chaves de API por organização, guardadas como SHA-256.** O segredo (`sb_live_` + 32 bytes aleatórios) aparece uma vez; o banco guarda só o hash e um prefixo visível. SHA-256 sem salt basta porque o segredo tem 256 bits de entropia (não há o que adivinhar) e permite achar a chave pelo hash a cada requisição. Não usamos plugin do Better Auth: a v1.7.7 não traz API keys no core, e precisamos de chaves da organização (não do usuário) com os nossos escopos. Escopos separam leitura de escrita; até 20 chaves ativas por organização; revogação e expiração valem na hora.
- **Paginação por página**, igual aos repositórios e às telas (`page`/`pageSize`, até 100). Só os eventos usam cursor (`after` = `sequence`), porque são lidos de forma incremental e crescem sem parar.
- **Limite de requisições e idempotência no Postgres**, sem infraestrutura nova: janela fixa de um minuto por chave (120 requisições, cabeçalhos `RateLimit-*` e `Retry-After`) e `Idempotency-Key` obrigatória em `POST`, com a primeira resposta guardada por 24 horas. Respostas 5xx liberam a chave para nova tentativa.
- **Eventos por outbox transacional.** O evento é gravado em `api_events`, com uma linha em `webhook_deliveries` por endpoint inscrito, na mesma transação da mudança (pedido, publicação): nunca há evento de algo que não aconteceu nem mudança sem evento. O worker varre as entregas pendentes e as envia (assinatura HMAC-SHA256 no cabeçalho `SellBridge-Signature`, com timestamp e tolerância de 5 minutos), com retentativas e backoff; `GET /events` serve de alternativa e de rede de segurança.
- **Erros em `application/problem+json`** (RFC 9457) com um `code` estável, `requestId` e `issues` por campo. Os textos para pessoas ficam em português, como no resto do produto.
- Versionamento pelo caminho: a v1 só recebe mudanças compatíveis (campos, parâmetros opcionais, eventos e códigos novos); qualquer quebra vira `/api/v2`.

## 2026-10-12: Central de suporte (cargos, filas e prazos)

O suporte sai do "todo admin vê tudo" para uma central com cargos, filas e prazos.

**Cargos.** `user.role` ganha `agent` (atendente) e `supervisor` além de `user` e `admin`, registrados no plugin admin do Better Auth com controle de acesso (`lib/auth-roles.ts`).

- Só `admin` recebe os poderes do plugin (banir, entrar como cliente, mudar cargo).
- O que cada cargo pode no suporte fica em `@sellbridge/shared/staff-access` e é checado no servidor pelo `staffMiddleware(permissão)`:
  - atendente responde e faz triagem;
  - supervisor também passa chamados de outras pessoas e vê métricas;
  - admin também gerencia clientes.
- O "modo administrador" vale para toda a equipe, e o menu mostra só o que o cargo pode usar. `PENDENTE CLIENTE (D11)`: matriz inicial assumida; ajustar quando o cliente definir as equipes.

**Prazo de resposta.** O relógio é `tickets.awaiting_since`:

- começa na primeira mensagem do revendedor sem resposta;
- para em qualquer resposta pública do suporte, inclusive "encaminhado ao fornecedor", que mantém o chamado aberto;
- volta a correr na reabertura.

O prazo é `awaiting_since` mais as horas da prioridade: urgente 2, alta 8, normal 24, baixa 48 (`RESPONSE_TARGET_HOURS`). São horas corridas; horário comercial e SLA por plano ficam para quando houver planos.

**Responsável.** A primeira resposta pública de quem não tinha o chamado o atribui a essa pessoa. Atendentes só assumem um chamado sem dono ou devolvem o próprio.

**Leitura.** `ticket_reads` guarda até quando cada pessoa leu a conversa. O "não lido" do revendedor considera respostas públicas do suporte; o da equipe, mensagens do revendedor. O aviso de resposta no sino passou a usar isso em vez do status `answered`, que não avisava respostas enviadas com outro status.

**Histórico.** `ticket_events` registra mudanças de status, responsável, prioridade, tema e a avaliação. `actor_id` nulo significa automático. O id é sequencial para manter a ordem de mudanças feitas no mesmo instante.

**Encerramento.**

- O revendedor pode encerrar e avaliar de 1 a 5, uma vez por encerramento (reabrir zera a nota).
- O job `ticket-auto-close` (worker, de hora em hora) encerra chamados respondidos e sem retorno há 7 dias (`AUTO_CLOSE_AFTER_DAYS`).

**E-mail.** Cada resposta pública dispara um e-mail ao revendedor com o link do chamado, sem copiar o texto da resposta. Uma falha no envio não derruba a resposta.

## 2026-10-13: Ferramentas da página do chamado (revendedor)

A conversa do chamado ganhou contexto e atalhos para o revendedor.

- **Pedidos vinculados.** `ticket_orders` liga pedidos da mesma loja ao chamado. Vincular e desvincular entram no histórico (`order_linked`, `order_unlinked`). O suporte vê os pedidos ao lado da conversa.
- **Quem recebe e-mail.** `ticket_followers` guarda exceções: quem abriu o chamado recebe sem linha própria; uma linha com `notify = false` silencia alguém, e colegas da loja entram com `notify = true` (evento `follower_added`). A resposta pública do suporte manda um e-mail para cada seguidor ativo.
- **Histórico para o revendedor.** A conversa mostra as mudanças que importam a ele (quem assumiu, encerramento, reabertura, tema, pedidos, colegas). Mudanças de prioridade e devolução para a fila ficam só para a equipe.
- **Visto pelo suporte.** Vem de `ticket_reads` de quem é da equipe; nada novo é gravado.
- **Código curto.** `#A3F2C1` são os 6 primeiros hexadecimais do id (`ticketCode`), só para citar; a URL continua usando o id completo.
- **Rascunho.** A resposta não enviada fica no `localStorage` do navegador, por chamado. É conveniência: some em janela anônima e nunca vai ao servidor.
- **Imagens anexadas.** `?inline=1` abre a imagem no navegador para a prévia; só vale para tipos `image/*`, que já são verificados pelos bytes no envio.

## 2026-10-13: Reserva de estoque na venda (item 01.a)

O estoque do fornecedor é **compartilhado** por todos os revendedores que vendem o produto: o primeiro pedido pago leva as unidades. São duas contas em `supplier_products`:

- `stock`: a contagem da prateleira, como o fornecedor informa (formulário e CSV do admin). O admin continua digitando o número físico.
- `reserved_stock`: unidades presas por pedidos pagos que ainda não saíram do fornecedor.

O que o revendedor pode vender é `greatest(stock − reserved_stock, 0)` (`repositories/sql/available-stock.ts`, `availableUnits` no domínio). Catálogo, anúncios, publicação e o sync com os marketplaces usam sempre esse valor; nenhuma tela do revendedor lê `stock` direto. Assim, reimportar a contagem física nunca apaga uma reserva (o defeito que a revisão independente achou na primeira versão, que baixava `stock` direto).

Cada item do pedido guarda o que fez em `order_items.stock_state` (regra em `packages/shared/src/domain/stock-reservation.ts`), sempre na mesma transação que grava o pedido (`upsertMarketplaceOrder` → `applyStockMoves`):

- **Pago:** `pending`/`short` → `reserved` com `UPDATE … SET reserved_stock = reserved_stock + qtd WHERE stock − reserved_stock >= qtd`. A trava de linha do Postgres serializa vendas simultâneas. Sem saldo, o item fica `short` (pendência do revendedor) e é tentado de novo enquanto o pedido estiver pago.
- **Enviado/entregue:** a unidade saiu da prateleira (`consumed`): `stock − qtd` e, se estava reservada, `reserved_stock − qtd`. Vale tanto para o status vindo do marketplace quanto para o envio marcado pelo fornecedor no link (`syncOrderFromShipments`). Se o fornecedor enviou mais do que a contagem dizia, a prateleira fica negativa (ele "deve" unidades até a próxima contagem) e o disponível fica 0; uma devolução devolve exatamente o que saiu.
- **Cancelado/devolvido:** `reserved` solta a reserva; `consumed` volta para a prateleira (`stock + qtd`); `short` só fecha. Todo passo troca o estado com `WHERE stock_state = <anterior>`, então reenvios do marketplace nunca contam duas vezes.
- `released` é final (pedido reaberto não reserva de novo). `untracked` são itens gravados antes da migration 0017: nunca mexem no estoque.

Itens que não vêm de um anúncio nosso não mexem em estoque. O pedido nunca é recusado por falta de estoque: ele é gravado e a falta fica visível (telas e aviso na parte 01.b). A importação de CSV trava os produtos do fornecedor em ordem de id (`FOR NO KEY UPDATE`) antes de gravar, a mesma ordem das vendas, para que importação e venda esperem uma pela outra em vez de travar em deadlock. Os pedidos de demonstração do seed nascem `untracked`.

Limites conhecidos: pedidos pagos e ainda não enviados na data da migration ficam `untracked`, então não seguram estoque; o disponível fica acima do real até eles saírem (a contagem seguinte do fornecedor corrige). Se o fornecedor reimporta a contagem depois de enviar e antes de o pedido virar "enviado" aqui, a baixa do envio desconta de novo e o disponível fica menor até a próxima importação (erro para o lado seguro: nunca vende a mais). Se o produto devolvido volta mesmo ao fornecedor no dropshipping é pergunta ao cliente (ligada a D5); por enquanto "devolvido" devolve à prateleira.

## 2026-10-13: Sync imediato e estoque de segurança (item 01.b)

**Política de estoque compartilhado.** Um produto de fornecedor pode estar publicado por vários revendedores. O primeiro pedido **pago** leva as unidades (reserva atômica, item 01.a); os outros ficam com o item "em falta" e o aviso chega ao revendedor (item 01.c). Nenhum revendedor tem cota própria do estoque do fornecedor.

**Sync na hora.** Sempre que o estoque muda, o worker recebe um pedido de sync imediato (`stock-price-sync`), além do agendamento de 15 em 15 minutos:

- pedido gravado pelo webhook que movimentou estoque (`upsertMarketplaceOrder` devolve `stockMoves`);
- envio marcado pelo revendedor, pelo link do fornecedor ou pelo rastreio do Mercado Livre (`features/fulfillment/shipments.server.ts`);
- edição e importação do admin (já existia; agora usa o mesmo `requestStockSync`).

Pedir o sync nunca derruba a gravação: se o Redis falhar, fica um aviso no log (`stock.sync_deferred`) e o agendamento envia a contagem minutos depois.

**Estoque de segurança.** `STOCK_SAFETY_UNITS` (worker, padrão 0, até 1000) tira N unidades vendáveis de cada produto do que vai para os marketplaces (`liveStock` no banco, `offeredUnits` no domínio, usados no sync e na publicação). O revendedor continua vendo o disponível real no SellBridge: a margem só protege contra contagens do fornecedor que atrasam em relação à prateleira.

**"Estoque atualizado há X".** O catálogo e a página do fornecedor mostram a data da última alteração do produto pelo admin (`supplier_products.updated_at`): contagem, preço ou dados do produto. Vendas não mexem nessa data (item 01.a). É um sinal de "quão fresco está o cadastro", não exatamente de quando a contagem foi conferida; uma coluna própria para a contagem fica para quando o fornecedor tiver acesso (D6).

**Limites conhecidos.** Cada pedido ou envio que mexe no estoque enfileira um sync; numa rajada de pedidos, o worker roda vários syncs seguidos, quase todos sem nada a enviar (a consulta é indexada e limitada a 200 anúncios, e um sync vazio não chama o marketplace). Deduplicar exigiria cuidado para não perder uma mudança que chega enquanto um sync já está lendo o estoque; fica para quando o volume pedir. O pedido de sync do worker espera no máximo 3 s pelo Redis, como o da web.

## 2026-10-13: Falta de estoque visível (item 01.c)

Um pedido pago cujo item ficou `short` (o fornecedor não tinha as unidades) aparece para o revendedor em dois lugares:

- **Sino**, aba Problemas: "Falta estoque para o pedido #X", com o produto e o que fazer ("Combine com ele ou cancele a venda."). O aviso é datado de quando a falta começou (`order_items.short_since`), então uma falta que chega depois de o revendedor abrir o sino conta como nova. Fica enquanto o pedido estiver pago e com item em falta: "Limpar tudo" não esconde falta aberta (é trabalho a fazer, não notícia). Some sozinho quando o estoque volta e o item é reservado, ou quando o pedido é cancelado. Lista um aviso por pedido, as faltas mais antigas primeiro. Por ora leva para `/pedidos`; o link direto vem com a página do pedido (item 20).
- **Pedidos › Operação**: o selo "Falta estoque" (`ToneStatus`, tom de aviso) empilhado sob o status do pedido.

O admin vê a reserva junto da prateleira na lista de produtos ("22 · 3 reservados"; se a prateleira ficou abaixo das reservas, "2 · 5 reservados · faltam 3"). A busca dos itens em falta usa o índice parcial `order_items_short_idx (tenant_id) WHERE stock_state = 'short'` (migration 0018, que também cria `short_since`), pequeno porque só guarda faltas abertas.

## 2026-10-13: Um anúncio por produto e loja (item 02.a)

Publicar de novo um produto numa loja que já tem anúncio dele é recusado no servidor: "Este produto já está publicado em {loja}. Edite o anúncio existente em Publicações." Publicar o mesmo produto em **outra** loja continua permitido. A regra vive em `createListingWithTargets`, que atende a publicação individual e a em massa.

**Por que trava de linha, e não índice único.** O produto está em `listings` e a loja em `listing_targets`, então o banco não consegue impor a regra sem copiar o produto para os destinos e migrar os dados existentes; e o encerramento de anúncio (item 23) vai precisar permitir republicar depois de encerrar. A transação trava as lojas de destino (`FOR UPDATE`, sempre em ordem de id) antes de conferir, então duas publicações simultâneas esperam uma pela outra e a segunda é recusada.

Na tela "Nova publicação", as lojas que já vendem o produto aparecem desativadas com "Já publicado aqui"; se todas já vendem, a tela diz isso e aponta para Publicações.

## 2026-10-13: Criação incerta destrava depois de 10 minutos (item 02.b)

Um timeout ou 5xx em `POST /items` não diz se o anúncio foi criado, então o marcador `creation_started_at` fica e a tentativa seguinte só concilia. Antes, ele nunca saía: sem anúncio encontrado, a publicação ficava em erro para sempre. Agora a ausência só conta como prova depois de uma janela de 10 minutos desde o marcador (o tempo para a busca de itens do vendedor mostrar um anúncio recém-criado). Dentro da janela, nada é criado e o erro pede para aguardar e reprocessar; depois dela, o conector chama `creationAbsent`, o worker limpa o marcador e a criação segue. Se o anúncio aparece, é adotado como antes.

**Por que 10 minutos.** É uma estimativa do atraso de indexação, não um número documentado pelo Mercado Livre; aprovada pelo usuário no ⏸1. Uma janela menor libera antes e aumenta o risco de anúncio duplicado. A conta usa o relógio do conector (`now`), o mesmo que os testes fixam.

## 2026-10-13: Status do pedido e do envio do Mercado Livre (item 04.a)

O mapa segue as tabelas oficiais (`gerenciamento-de-vendas`, `gerenciamento-de-envios`), com um exemplo de resposta por status em `packages/marketplaces/src/mercado-livre/fixtures/`.

- **Pedido com `fraud_risk_detected`** fica pendente mesmo pago: o Mercado Livre manda não enviar, e pendente é o estado que já impede encaminhar ao fornecedor. Status desconhecido também fica pendente, agora com log.
- **Envio: dois status novos, só do marketplace.** "Não entregue" (`not_delivered`) e "Devolvido" (`not_delivered` com subestado de devolvido). Ninguém os escolhe à mão: a atualização manual só avança para a próxima etapa ou cancela, e cancelar deixa de valer depois do despacho. Registrar uma ocorrência num envio "Não entregue" continua permitido. Antes do despacho (`pending`, `handling`, `ready_to_ship`) o Mercado Livre não muda nada: as etapas do fornecedor são mais precisas.
- **Entregue, Devolvido e Cancelado são finais** (`SETTLED_FULFILLMENT_STATUSES`): uma leitura atrasada não reabre o envio. Depois do despacho, o envio não pode mais ser cancelado pela tela (`DISPATCHED_FULFILLMENT_STATUSES`).
- **O pedido não muda por um envio que não chegou.** Ele só sobe para enviado ou entregue quando todos os envios sobem; reembolso e devolução no dinheiro são o item 04.b.
- **Hosted View.** A visão completa de `GET /orders/{id}/shipments` foi descontinuada no fim de setembro de 2026, e com ela a consulta de envio e a etiqueta quebrariam em loja real. Agora a lista traz só `{ id, type }`, e o envio de venda (`forward`) é lido em `GET /shipments/{id}`.
- **Migration 0019** amplia a regra `order_shipments_status_check` para os dois status novos. O plano previa não precisar de migration; a regra no banco só apareceu no teste.

## 2026-10-13: Reembolsos e devoluções do Mercado Livre (item 04.b)

- **Reembolso.** O pedido do Mercado Livre informa, em cada pagamento, quanto já voltou ao comprador (`transaction_amount_refunded`). A soma vira um único ajuste por pedido, marcado com `marketplace_key = 'refund'` (migration 0020, índice único por pedido e chave). Cada sincronização atualiza esse ajuste para o total mais recente; sincronizar de novo não soma dinheiro. Quando a fonte não informa o valor, o último conhecido fica. Ajustes lançados à mão (chave nula) nunca são tocados.
- **Como o reembolso conta** segue a regra de lucro da fase 3: num pedido que ainda conta receita, desconta do lucro (`refund`); num pedido devolvido, que não conta receita, aparece em "Devoluções" (`return`); num cancelado, sai.
- **Pedido devolvido.** O Mercado Livre não tem status de pedido "devolvido": o pedido segue pago. Viramos o pedido para devolvido quando todo envio de venda voltou ao vendedor, ou quando o pacote de devolução do comprador chega. Uma sincronização posterior não o devolve a "pago"; só o cancelamento muda. Consultar o envio de um pedido devolvido não faz nada.
- **Estoque na devolução (decisão do usuário no ⏸1).** As unidades que já saíram não voltam sozinhas à prateleira do fornecedor: no Mercado Livre a devolução vai para o endereço do vendedor, que é o revendedor. O item é encerrado (`settle`); o fornecedor ajusta a contagem quando receber o produto. Unidades só reservadas continuam liberadas, e o cancelamento continua devolvendo à prateleira.

## 2026-10-13: Envio com selo e linha do tempo (item 04.c)

- O status do envio usa o mesmo `ToneStatus` do status do pedido, com a mesma paleta (`FULFILLMENT_TONES`): aguardando em cinza, etapas em andamento em azul, entregue em verde, não entregue em âmbar, devolvido em vermelho como o pedido devolvido, cancelado em cinza.
- O histórico do envio segue a linha do tempo do cliente no admin (`CustomerTimeline`): trilho, ponto na cor do status, "por {quem}", nota em cinza e data relativa; o mais recente em cima. O painel é o mesmo na operação do revendedor e no link do fornecedor.
- A nota gravada nas leituras do Mercado Livre deixou de mostrar o status cru em inglês ("Consulta do marketplace: not_delivered"): o rótulo do status já diz o que houve, e a nota só traz um código de rastreio quando ele chega.
- O Financeiro não mudou: reembolso e devolução já tinham lugar no detalhe do pedido, no resumo, nos gráficos e no CSV; o 04.b passou a alimentá-los com dados do Mercado Livre.

## 2026-10-13: Reparo da migration 0008 pulada (item 05)

No `_journal.json`, o `when` da 0007 é maior que o da 0008, e o Drizzle só aplica migrations mais novas que a última registrada: um banco que recebeu a 0007 antes de a 0008 existir pulou a 0008 sem erro e ficou sem as tabelas da API pública. A 0021 (`0021_repair_public_api.sql`, escrita à mão) repete tudo o que a 0008 cria, cada comando protegido (`IF NOT EXISTS`, `pg_constraint`, `duplicate_object`), então não faz nada onde a 0008 rodou. O journal das migrations antigas não foi editado. Nenhuma migration entre a 0009 e a 0020 toca essas tabelas, por isso o reparo pode vir no fim.

`src/migrations.test.ts` cria bancos descartáveis no mesmo servidor: M1 aplica tudo do zero duas vezes; M2 aplica 0000–0007 à mão, registra a 0007 com o `when` do journal, roda o migrate e confere tabelas, índices, chaves estrangeiras e colunas iguais às de um banco novo.

## 2026-10-13: Envio cancelado e reencaminhamento (item 06)

- **Envio cancelado não conta** para o status do pedido (`reconciledOrderStatus` ignora os cancelados): com dois fornecedores, um cancelado e o outro entregue, o pedido fica entregue. Se só sobram cancelados, o pedido segue pago, esperando reencaminhamento.
- **Reencaminhar ao mesmo fornecedor** (`reforwardShipment`): reabre o envio cancelado de um pedido pago com os mesmos itens e endereço, um link novo (o antigo deixa de valer) e o status "Aguardando fornecedor". O cancelamento e o motivo ficam no histórico. Reaproveita a linha do envio porque há um envio por fornecedor e pedido (`order_shipments_order_supplier_idx`).
- **Trocar de fornecedor fica para um item próprio** (decisão do usuário no ⏸1): o item do pedido está preso ao produto de um fornecedor, e trocar pede escolher um produto equivalente e recalcular custo, margem e estoque.
- **Aviso no sino** (`shipment_cancelled`, aba Problemas): só quando quem cancelou foi o fornecedor, com o motivo que ele escreveu. Como a falta de estoque, é trabalho a fazer: "Limpar tudo" não o esconde, e ele some quando o envio é reencaminhado ou o pedido deixa de estar pago.

## 2026-10-13: O fornecedor não declara a entrega (item 07)

Pelo link, o fornecedor avança até "Enviado" e registra ocorrências, mas não marca "Entregue": a entrega grava `deliveredAt`, libera a avaliação do revendedor e, no item 34, vai liberar o pagamento do próprio fornecedor, então não pode depender da palavra dele. A regra vive no servidor (`writeShipmentStatus` recusa `delivered` quando quem age é o fornecedor: "A entrega é confirmada pelo marketplace ou pelo revendedor."), e a tela do link segue: depois de "Enviado", no lugar do botão aparece essa frase (`ShipmentPanel` com `actsAs="supplier"`). Quem confirma é o Mercado Livre (leitura do envio) ou o revendedor (painel do pedido); o histórico guarda a origem em `shipment_events.actor`.

## 2026-10-13: Dados da página do pedido (item 20.a)

`getOrderPage` (`repositories/order-page.ts`) junta, para um pedido da conta, o que a página `/pedidos/$orderId` mostra: o pedido com itens e ajustes (`getOrderDetail`), o dinheiro pela mesma regra do Financeiro (`computeOrderFinance`), a linha do tempo de status e a avaliação de cada fornecedor do pedido. Os envios ficam com a própria consulta do painel (`getFulfillmentDetail`), que a página já usa. Pedido de outra conta responde "não encontrado".

- **Linha do tempo** vem de `order_status_changes` (migration 0022): uma linha por status, gravada na mesma transação da venda (na data da venda) e de cada mudança, pela sincronização ou pelos envios. Não usa `api_events`, que o worker apaga depois de 30 dias: o histórico de um pedido antigo sumiria ou começaria no meio. A migration copiou o que ainda havia nos eventos; pedido sem nenhuma linha aparece como um passo só, no status atual e na data do pedido.
- **Avaliação** usa `canReviewOrder`, a regra da aba de avaliações, para as duas telas dizerem o mesmo do mesmo pedido.
- **Link para a venda no Mercado Livre** (`marketplaceOrderUrl`): `mercadolivre.com.br/vendas/{id}/detalhe`, só para número de pedido numérico; loja simulada não tem link. O endereço não está na documentação lida e fica a homologar com a conta de teste.

Revisão do item 07 (13/10): a trava depende de quem age (`"reseller" | "supplier"`, pelo escopo da conta ou do link), não do rótulo exibido no histórico; os rótulos (`SHIPMENT_ACTORS`) e a frase de quem confirma a entrega (`DELIVERY_CONFIRMED_BY`) vivem num lugar só, em `shared/schemas/fulfillment.ts`, e o aviso de envio cancelado do item 06 usa a mesma constante. Na tela do link, a frase vem antes da ocorrência e diz "a loja que fez a venda, ou o rastreio do Mercado Livre", sem o jargão "marketplace". Fica para depois (com o item 22): lembrar o revendedor de confirmar a entrega de um envio parado em "Enviado" numa loja sem rastreio automático.

## 2026-10-13: Página do pedido (item 20.b)

`/pedidos/$orderId` segue o esqueleto da página de chamado: link de volta, título com o selo de status, coluna principal e cartões laterais. A rota de Pedidos passou para `pedidos/index.tsx` para caber a página.

- **Coluna principal:** itens (quantidade × preço e custo) e o envio, que é o mesmo `OrderOperations` do diálogo "Operar pedido" (encaminhar, painel com linha do tempo, link do fornecedor, reencaminhar). O número do pedido fica com quem mostra: o título do diálogo, o cabeçalho da página. Pedido bloqueado (pendente, cancelado, devolvido) sem envio mostra só o aviso, sem o formulário de encaminhar.
- **Lateral:** "Dinheiro" com o `OrderBreakdown` do Financeiro (o tipo passou a aceitar só os campos de dinheiro, que a linha do relatório e a página têm) e "Andamento do pedido" no desenho das outras linhas do tempo, o mais recente em cima. O primeiro passo usa a data da venda, não a hora em que a sincronização a gravou.
- **No celular** o resumo (dinheiro e andamento) vem logo depois do título: no HTML ele vem antes da coluna principal, e o grid o leva para a direita no computador.
- **Cortado do plano D0:** o cartão "Entrega" repetia o endereço que o painel do envio já mostra.
- **Como se chega:** o número do pedido na aba Operação é link para a página, e os avisos de falta de estoque e de envio cancelado abrem a página do pedido.
- **Acertos no painel do envio, que valem também para o diálogo:** os botões de impressão quebram linha em vez de transbordar em 320 px, e o bloco do link do fornecedor some quando o envio está encerrado e não há link novo (deixava um vão).
- O transbordo de ~21 px em 1024 px vem do menu da conta no cabeçalho, igual em todas as páginas; ficou como tarefa separada.

## 2026-10-14: Filtros da Operação e avaliação dentro do pedido (item 20.c)

- **Filtros no endereço:** a aba (`view`) e os filtros da Operação (`opQuery`, `stage`, `period`, `from`, `to`, `store`, `opPage`) vivem na URL de `/pedidos` (`operationsUrlSearchSchema`), com nomes próprios para não colidir com os da aba Avaliações (`query`, `page`). O número do pedido abre a página com `?back=operations`, e o "← Pedidos" então volta no histórico: a lista reaparece com a busca, a etapa, o período e a página de antes. Vindo de um aviso ou de um link, o mesmo botão leva a `/pedidos`.
- **Período "Tudo" é o padrão da Operação:** a fila de trabalho não pode esconder um pedido antigo parado. Os demais períodos são os dos relatórios (7, 30, 90 dias, 6 meses, personalizado), resolvidos no servidor por `resolvePeriod` sobre a data da venda. `PeriodFilters` (relatórios) passou a aceitar a lista de períodos (`presets`) e o rótulo "Tudo"; os relatórios seguem iguais.
- **Busca sem botão:** a Operação usa o `SearchInput` com o mesmo atraso das outras listas. Uma busca que chega depois de abrir um pedido não puxa a tela de volta (a rota confere o endereço atual antes de navegar).
- **Avaliação no pedido:** cartão "Avaliação" na lateral, com o mesmo botão e diálogo da aba Avaliações (`ReviewAction`, agora compartilhado) e a mesma regra (`canReviewOrder`). Sem entrega, diz "Disponível depois da entrega". Salvar uma nota atualiza a página do pedido e a lista.
- **Lista vazia:** estado vazio do sistema ("Nenhum pedido encontrado"), no lugar da frase solta abaixo da lista.

## 2026-10-14: Limites numéricos e de tamanho (auditoria)

- **Pedidos do Mercado Livre fora da faixa são recusados**, com o webhook marcado como falho em vez de gravar errado: valores negativos ou acima de R$ 21.474.836,47 (o teto da coluna `integer` de centavos), quantidade fora de 1..1.000.000, data da venda que não é um instante ISO e id numérico além de 2^53. A soma de taxas ou de reembolsos que não cabe na coluna também recusa o pedido. Sem `payments` no pedido, o reembolso conta como "não informado" e o último valor fica.
- **Reembolso do marketplace limitado ao total do pedido:** o total do ML inclui o frete pago pelo comprador, que não é receita aqui.
- **Status não volta para trás com atualização atrasada:** pedido enviado ou entregue não volta a "pendente", e entregue não volta a "enviado". Voltar a "pago" continua possível (envio não entregue volta à fila de trabalho, regra do 04.c); cancelamento e devolução continuam valendo.
- **Relatórios multiplicam custo e preço por quantidade em `bigint`:** um item de R$ 1 milhão com 22 unidades derrubava todos os relatórios da conta.
- **Publicação em massa respeita o teto de R$ 1.000.000,00** do anúncio avulso e recusa a chamada listando os produtos acima dele.
- **Ocorrências por envio:** até 100 registros no histórico de um envio; depois disso o link do fornecedor só avança a etapa.
- **Corpos de requisição** (API pública, webhook do ML, webhook do Stripe) são lidos com contagem de bytes, também sem `Content-Length`. Evento rejeitado do ML grava o corpo só até 2 KB; acima disso, só o tamanho. O caractere nulo é recusado na API pública (400), retirado das buscas e dos eventos guardados.
- **Datas na tela em horário de São Paulo** (`relative-time.ts`), também quando o servidor renderiza em UTC.

## 2026-10-14: Revisão de qualidade (sanitização, async, performance, segurança, lógica, padrões do navegador)

Prompt reutilizável em `docs/prompts/revisao-qualidade.md`.

- **Link do fornecedor depois do fim:** com o envio encerrado (entregue, devolvido, cancelado) ou o pedido cancelado ou devolvido, o link mostra o histórico, mas não o endereço do comprador nem os botões de imprimir; a etiqueta do marketplace é recusada pelo link. As duas server functions públicas do link passaram a usar o mesmo filtro de erros das outras (`publicMiddleware`): erro de banco nunca chega ao anônimo com consulta e parâmetros.
- **Encaminhar só pelo botão:** Enter num campo de endereço não envia mais o formulário (um botão de envio desativado vem primeiro e absorve o envio implícito do navegador).
- **Página além do fim na Operação:** o servidor mostra a última página com pedidos, nunca uma lista vazia sem paginação.
- **Cartão "Avaliação":** diz por que não dá para avaliar: antes da entrega, prazo de 60 dias encerrado, ou pedido sem venda (cancelado ou devolvido).
- **Pedidos:** cada aba busca só os próprios dados, e a Operação vem pronta no primeiro carregamento. A página do pedido busca o envio junto com o resto. Salvar uma avaliação atualiza só a página daquele pedido. Uma ocorrência no envio não pede mais sincronização de estoque.
- **Devolvido continua devolvido** mesmo com um "pendente" atrasado do marketplace.
- **"Ontem" e "anteontem"** contam dias do calendário de São Paulo, não blocos de 24 horas.
- **Padrões do navegador (global, `styles.css`):** `color-scheme` por tema (barras de rolagem e controles nativos escuros no tema escuro), sem realce azul de toque, seleção de texto na cor da marca, anel de foco dos links igual ao dos botões, preenchimento automático sem fundo amarelo ou azul, e campos com pelo menos 16 px em telas de toque (o iOS não amplia a página ao focar). O `Button` vem com `type="button"` por padrão. Campos de código e link de rastreio sem maiúscula automática nem correção no celular. Foco volta ao botão "Editar avaliação" depois de avaliar.

## 2026-10-13: Produto indisponível não é oferecido no marketplace (item 08.a)

- **"Ignorar" é mandar estoque 0, não pular o anúncio.** Pular deixaria o estoque antigo no Mercado Livre e o anúncio venderia o que ninguém entrega. A sincronização manda 0 (o preço segue normal) enquanto o produto ou o fornecedor está inativo, ou enquanto o fornecedor não cobre a cidade ou a UF do dono do anúncio. A regra está em `shared/domain/catalog-availability.ts` (motivo e frase) e, no SQL, em `repositories/sql/supplier-coverage.ts` (`sellableOnMarketplace`), o mesmo `coversRegion` do catálogo.
- **Revendedor sem região cadastrada conta como coberto** (aprovado no ⏸1): ninguém publica sem CEP, e zerar anúncios reais por falta de dado faria mais mal do que bem.
- **Publicação na fila** de um produto que ficou indisponível falha de vez, sem chamar o marketplace, com a frase do motivo no card; o revendedor pode reprocessar quando o produto voltar.
- **Sincronização na hora** ao salvar um fornecedor no admin (a cobertura pode ter encolhido), ao ativar ou desativar produto ou fornecedor e quando o revendedor troca o CEP. Se o Redis falhar, a sincronização agendada de 15 minutos alcança. A troca de região feita pelo admin (`customers.functions.ts`, item 12 do chat B) ainda não dispara; entra na junção das branches.
- Pausar os anúncios, avisar cada revendedor e auditar a desativação é o item 08.b.

## 2026-10-13: Desativar produto ou fornecedor pausa os anúncios (item 08.b)

- **Pausar na mesma transação.** Desativar um produto ou fornecedor no admin (botão ou CSV com `ativo = nao`) muda para `paused` os anúncios publicados dele, de todos os revendedores (`pauseUnsellableListings`). A sincronização manda estoque 0, e o admin vê quantos anúncios pausou.
- **Reativar não reativa sozinho.** Os anúncios continuam pausados até o revendedor decidir. Enquanto o produto estiver indisponível, o servidor recusa retomá-lo (numa ação em massa, pula os indisponíveis), e o menu do card mostra "Indisponível" no lugar de "Reativar".
- **Aviso no sino** (`listing_unavailable`, aba Problemas): calculado do estado atual, como a falta de estoque, sem tabela nova. Fica até o produto voltar ("Limpar tudo" não o esconde). Também avisa o anúncio de fornecedor que deixou de cobrir a região do revendedor, que não é pausado (o 08.a já zera o estoque).
- **Card:** o rodapé vermelho do "esgotado" passa a dizer o motivo ("Fornecedor inativo", "Produto fora do catálogo", "Fora da sua região") e o que fazer; preço riscado e foto em cinza, sem a faixa "Esgotado".
- **Auditoria das escritas do catálogo adiada para o item 28** (decisão do usuário no ⏸1): `admin_audit_events` exige o cliente afetado (`userId`) e só o chat principal cria migrations.
- **Reativar × desativar ao mesmo tempo:** a reativação lê a disponibilidade com `FOR SHARE` nas linhas do produto e do fornecedor, na mesma transação do update. Se o admin desativa no meio, um espera o outro, e o resultado é sempre "pausado" (teste de concorrência em `catalog-deactivation.test.ts`). Uma publicação em andamento no instante da desativação pode terminar "no ar" com estoque 0 (08.a); o card e o sino mostram o motivo e o menu oferece "Pausar".
- **Pendente para o dono das migrations (principal):** índice em `listings.supplier_product_id`. Hoje a pausa de um fornecedor grande varre os anúncios de todos os revendedores dentro da trava do fornecedor.

## 2026-10-15 · Titular da conta (CPF) e fornecedores abertos a todos

- **Titular:** o cadastro pede nome completo e CPF, guardados em `tenant_profile` (migration 0024, colunas anuláveis) só com os dígitos e validados na borda (`cpfSchema`). Servem para notas fiscais e cobranças; não vão para logs nem para as telas da equipe (`getCustomerDetail` e a troca de região do admin devolvem o endereço sem `cpf` e `fullName`).
- **Contas antigas sem CPF:** o passo "Seu cadastro" do guia volta a aparecer até o titular ser informado, e a tela "Alterar seus dados" pede nome e CPF para salvar. Escolha consciente: o dado é necessário para cobrar. Publicar não exige o CPF.
- **Fornecedores:** a lista e a página de cada fornecedor abrem para qualquer revendedor, com ou sem endereço; o endereço só marca quem entrega. Publicar continua exigindo a cobertura no servidor (`getCatalogProductForRegion`, `getRegionProducts`). Custo e preço sugerido de todos os fornecedores ativos ficam visíveis a todo revendedor.
- **Pendências registradas:** a lista de fornecedores não tem paginação (cresce com o número de fornecedores); `getSupplierForRegion` e `listNichesForRegion` ficaram sem uso fora dos testes; a saúde do cliente no admin ainda considera "tem região" sem olhar o CPF.

## 2026-10-14: Uma loja do marketplace pertence a uma organização por vez (item 03, chat B)

- **Uma conexão viva por loja.** O índice único parcial da 0023 (`store_connections_live_shop_idx`, tudo menos `disconnected`) garante que a mesma conta do Mercado Livre não fica conectada em duas organizações. Conectar uma loja que outra organização tem conectada, expirada ou com erro é recusado com "Esta loja já está conectada em outra conta do SellBridge. Desconecte-a lá antes de conectar aqui." Reconectar na mesma organização continua permitido.
- **Conexão simultânea:** quando duas organizações conectam a mesma loja ao mesmo tempo, as duas passam pela checagem e o índice recusa a segunda; `upsertStoreConnection` traduz essa recusa para o mesmo conflito, e a tela de lojas mostra a mesma mensagem (antes, "Não foi possível conectar a loja").
- **Webhook vai para o dono atual** (aprovado no ⏸1): o evento identifica a loja, não a organização, e `findConnectedStoreByShop` acha a única conexão viva. Uma venda retida enquanto a loja estava expirada em A entra em B se A desconectar e B conectar a mesma conta antes do reprocessamento: B é quem tem o acesso à conta no marketplace.

## 2026-10-14: Dono da plataforma e contas da equipe (item 10.a, chat B)

- **Dono da plataforma** é a conta com e-mail em `ADMIN_EMAILS`, **e-mail verificado** e papel `admin` (aprovado no ⏸1). Uma conta com e-mail da lista ainda não verificado continua protegida, mas não ganha poder de dono. Regra única em `packages/shared/src/domain/platform-owner.ts`.
- **Só o dono gerencia a equipe.** Conta de atendente, supervisor, admin ou com e-mail da lista só é bloqueada, desbloqueada, rebaixada, removida, editada, tem senha trocada ou sessões listadas e encerradas por um dono. Dar papel da equipe a alguém, trocar o e-mail de uma conta para um e-mail da lista ou criar conta com um deles também exige dono: a mudança é conferida antes e depois.
- **Vale em todo caminho:** a trava roda no hook `before` do Better Auth (`apps/web/src/lib/server/account-protection.ts`) para todas as rotas do plugin admin que agem sobre uma conta, chamadas pela tela do app ou direto por HTTP. Os papéis são lidos como lista ("user,admin"), como o plugin os concede. As funções do app usam a mesma regra e devolvem à ficha o que quem vê pode fazer (`access`).
- **Ficha do cliente:** o cabeçalho mostra "Dono da plataforma"; para um admin comum, perfil e acesso de uma conta da equipe ficam visíveis e travados, com a frase do motivo, e o papel só muda pelas mãos de um dono.
- **Fica para o 10.b:** fechar por HTTP as rotas do plugin que o app não usa (`create-user`, `remove-user`, `set-user-password`, `list-users`…) e auditar o que sobrar. **Para o 10.c:** trocar o e-mail pelo admin pede nova verificação.

## 2026-10-14: Rotas do plugin admin fechadas ao navegador (item 10.b, chat B)

- **O navegador só chama duas rotas do plugin admin:** "entrar como cliente" (`/admin/impersonate-user`) e "voltar ao admin" (`/admin/stop-impersonating`). Todas as outras `/api/auth/admin/*` (criar, listar, ver, editar, mudar papel, trocar senha, bloquear, desbloquear, remover, listar e encerrar sessões, checar permissão) respondem 404 "Rota indisponível" a qualquer chamada HTTP, inclusive do dono. A lista é de rotas abertas: uma rota nova do plugin nasce fechada. Regra em `apps/web/src/lib/server/auth-route-policy.ts`, chamada no hook `before` do `auth.ts`, junto com o bloqueio de `/organization/*` que já existia.
- **Por quê:** as telas do admin agem pelas funções do servidor (`customers.functions.ts`), que conferem quem pode agir (item 10.a) e gravam a ação na linha do tempo do cliente. Pelas rotas cruas, um admin trocava a senha de um revendedor, apagava a conta ou criava contas sem deixar registro. Escolhido "desabilitar" em vez de "exigir dono e auditar", porque nenhuma tela usa essas rotas.
- **Continua valendo:** as chamadas `auth.api.*` do servidor (sem `request`) passam pela trava do 10.a; a criação de organização segue desligada (`allowUserToCreateOrganization: false`, `disableOrganizationDeletion`), e `requireTenantSession` confere a cada chamada se a pessoa ainda é membro da organização ativa.

## 2026-10-15: Custo pendente fica fora do lucro (item 09.b)

- **O que é custo pendente:** um item de pedido sem produto do catálogo (`order_items.supplier_product_id` nulo). Hoje isso só acontece quando a venda vem de um anúncio criado fora da SellBridge na mesma loja: não sabemos quanto o produto custou. Antes ele entrava com custo 0 e inflava o lucro.
- **Receita inteira, lucro só do que tem custo** (modelo aprovado no ⏸1): a venda com algum item de custo pendente continua na receita ("você vendeu"), mas o custo, a tarifa do marketplace, os reembolsos, as comissões, a taxa da SellBridge e o lucro dela ficam em zero. A receita dela aparece à parte (`pendingCostRevenueCents`), para a conta fechar: receita − receita pendente − custos e taxas = lucro. A regra vale para o pedido inteiro, mesmo que só um item seja de fora.
- **Sem migration:** "custo desconhecido" é derivado de "item sem produto", não de uma coluna nova. Nenhum código apaga produto de fornecedor; se um dia apagar, os itens daquele produto (`on delete set null`) passariam a contar como pendentes, e isso precisa ser revisto junto.
- **Uma regra só:** `computeOrderFinance` (`shared/domain/finance.ts`, custo `null` = desconhecido) e o SQL de `repositories/reports.ts` dizem o mesmo; `orderFinanceInput` (`order-detail.ts`) faz a ponte para a página do pedido e para a API pública.
- **CSV:** coluna nova "Custo pendente" (Sim/Não) e lucro em branco nesses pedidos. **API pública:** só campos novos (`pendingCostRevenueCents` nos totais, `pendingCostOrders` no resumo); nenhum campo antigo mudou de formato.
- **Fora do escopo:** o revendedor informar o custo à mão (precisa de coluna nova) e religar o item quando o anúncio aparece depois (mexe na reserva de estoque). As telas (aviso, gráfico, cascata, extrato, painel e página do pedido) são a parte 09.c.

## 2026-10-15: Custo pendente nas telas (item 09.c)

- **Uma marca só para "não sabemos":** hachura diagonal no cinza da receita, sem cor nova (aprovado no ⏸1). Vale para a camada do gráfico de barras, o degrau "Pendente" da cascata, os marcadores dos tooltips e da legenda e a barra de partes do pedido. No texto, sublinhado tracejado neutro; no extrato, `ToneStatus` âmbar "Custo pendente" no lugar do lucro.
- **A conta fecha na tela:** "Você vendeu X. Y de N vendas ainda não têm custo e ficaram fora do lucro. Do restante, …"; o custo do gráfico é receita − pendente − lucro; a margem (cabeçalho, gráfico de margem, lojas, Painel) é sobre a receita com custo conhecido (`profitMargin`), vazia quando não há nenhuma.
- **Painel:** o aviso fica na frase de leitura do período; o painel de atenção (do principal) não ganhou item novo.

## 2026-10-15: Troca de e-mail pela equipe e regras do "entrar como cliente" (item 10.c, chat B)

- **E-mail trocado pela equipe volta a ser não confirmado.** Quando um admin muda o e-mail de um cliente, a conta perde a marca de verificada, o novo endereço recebe o link de confirmação e o antigo recebe um aviso com o novo mascarado ("n***@loja.com.br") e o caminho para o suporte. A linha do tempo registra "Trocou o e-mail (aguarda confirmação)" sem os endereços. Falha no envio fica no log e não desfaz a troca (`features/admin/email-change.server.ts`).
- **Ações bloqueadas durante o "entrar como cliente"** (recusadas no servidor, pelo nome da função, em `lib/server/impersonation.ts`, aplicadas no `tenantMiddleware`): criar e revogar chaves de API; criar, excluir, ligar e desligar webhooks; desconectar loja; assinar e mudar a assinatura; dados do titular (CPF). Também ficam fechadas as rotas de segurança da conta do Better Auth (senha, sessões, vínculo e desvínculo de Google, tokens). Um teste confere que todo nome da lista existe, para uma renomeação não reabrir a trava. Conectar loja durante a visita e os botões da tela de Lojas entram depois da etapa 4 do chat de CPF (ordem combinada com o principal).
- **Tudo o mais fica registrado com o nome do admin:** cada escrita feita "como cliente" (inclusive abrir ou responder chamado e trocar nome ou foto) vira "Como o cliente: …" na linha do tempo, depois do sucesso. Marcar como lido não entra.
- **Duração explícita de 1 hora**, conferida no servidor pela criação da sessão (sem depender de cookie do navegador). O banner mostra "até HH:MM" e, a partir de telas médias, o que fica bloqueado; "Voltar ao admin" registra "Saiu da conta do cliente" quando a saída dá certo.
- **Promoção a dono apaga todas as formas de entrar** (senha e logins sociais) e as sessões, numa transação (`repositories/owner-promotion.ts`). O dono volta pelo link de redefinição de senha ou entrando com o Google de novo.

## 2026-10-15: Um modelo só de taxa para a prévia e o Financeiro (item 15.a)

- **Uma fórmula:** `shared/domain/fee-model.ts` estima a venda montando o pedido e chamando o próprio `computeOrderFinance` do Financeiro. Uma venda cobrada como o modelo estima termina com o lucro que a prévia prometeu, inclusive a taxa da SellBridge (`PLATFORM_FEE_BASIS_POINTS`), que a prévia ignorava (B17).
- **Configuração** (Zod, `.env.example`): `ESTIMATED_MARKETPLACE_FEE_BASIS_POINTS` (padrão 1400, os 14% de antes), `ESTIMATED_SHIPPING_CENTS` (padrão 0; `TODO(client:D5)`, quem paga o frete) e `MIN_MARGIN_PERCENT` (padrão 0, aprovado no ⏸1: só proíbe vender com prejuízo depois das taxas; o piso no servidor entra na 15.b).
- **Taxa por categoria:** a estrutura aceita uma taxa por categoria, mas fica vazia; nenhum percentual foi inventado. Ler a taxa real do Mercado Livre (`/sites/MLB/listing_prices` por categoria e preço, com cache) é uma tarefa separada (decisão do usuário no ⏸1).
- **Frete junto da tarifa:** o pedido tem um campo só para o que o marketplace fica; o frete estimado entra nele. Só bate com o Financeiro quando os pedidos reais gravarem o frete ali também (depende da D5).
- **Preço para uma margem:** o menor preço que mantém a margem depois de todas as taxas. As duas taxas arredondam para centavos, então um preço maior pode guardar um centavo a menos de lucro; a busca parte do limite exato de baixo e só sobe (a versão antiga de `profit.ts` errava por alguns centavos, por exemplo R$ 16,62 em vez de R$ 16,60).
- **Para as telas (15.b):** `getFeeSchedule` (`features/reports`, `tenantMiddleware`) entrega o modelo ao cliente.

## 2026-10-15 · Trocar de fornecedor num envio cancelado: não fazer

Decisão do usuário no ⏸1. Com a regra R3 ("uma loja, um fornecedor", etapa 4 do chat CPF), todo anúncio de uma loja é do fornecedor dela: mandar o pacote de um envio cancelado a outro fornecedor faria a loja anunciar o produto de A e entregar o de B, além de exigir um "produto equivalente" e recalcular custo, margem e estoque. Quando o fornecedor recusa, o revendedor reencaminha ao mesmo fornecedor (item 06) ou cancela a venda. Cancelar direto no marketplace fica para o item 22.

## 2026-10-15 · Rastreio automático e previsão de entrega (item 22.a)

- **Tarefa periódica no lugar do tópico `shipments`:** o worker lê a cada 30 minutos os envios do Mercado Livre ainda a caminho (fila `shipment-tracking`, 100 pedidos por vez, um de cada vez, o lido há mais tempo primeiro). O tópico `shipments` não entrou: a notificação traz só o id do envio, e achar o pedido exige mais uma chamada; fica para quando houver conta de teste para homologar. Uma leitura que falha marca `tracked_at` e vai para o fim da fila.
- **Datas do marketplace** em `order_shipments` (migration 0028): `estimated_delivery_at`, `dispatch_deadline_at` e `tracked_at`, com índice parcial nos envios a caminho. Ausência de data numa leitura não apaga a conhecida.
- **Revisão independente** (corrigido): o token é decifrado dentro do `try` (um token ilegível falha só aquele pedido); pedidos divididos entre fornecedores e lojas com token vencido ficam fora da lista; o índice é `tracked_at NULLS FIRST` e o filtro de status vai como constante, para casar com o índice parcial; cada nó do `lead_time` é lido sozinho e datas `unknown`/`unknown_frame` não viram previsão; a sincronização de estoque só roda se algum envio mudou de fato (`applyMarketplaceShipment` devolve `changed`); a junção confere o tenant da loja.
- **Regra de atraso** em `shared/domain/shipment-delay.ts` (prazo vale o dia inteiro em São Paulo, porque o ML data à meia-noite -03:00): despacho atrasado (com o fornecedor depois do prazo), entrega atrasada (enviado depois da previsão) e "confirme a entrega" (enviado há mais de 7 dias sem previsão, lojas fora do ML). As telas e o aviso no sino vêm na 22.b.

## 2026-10-15: Uploads seguros (item 11, chat B)

- **Teto do corpo antes de ler** (já vinha do audit): suporte e foto usam `readFormDataWithin`, que recusa pelo `Content-Length` e conta o stream, parando no limite.
- **O chamado é conferido antes de gravar o anexo:** responder chamado de outra organização (ou inexistente) dá 404 e a equipe respondendo chamado encerrado dá 409 sem nenhum arquivo ir para o disco (`findTicketForMessage`). A limpeza de `saveWithAttachments` continua como segunda camada para a corrida rara em que o chamado muda entre a checagem e a gravação.
- **Limite de envios por conta, em memória** (aprovado no ⏸1): anexos do suporte, 30 mensagens **com arquivo** a cada 10 minutos (abrir, responder, resposta da equipe; resposta só com texto não conta, para o atendente nunca ver "muitos arquivos" sem ter mandado nenhum); foto do perfil, 10 a cada 10 minutos. A foto confere antes de ler o corpo; o suporte confere logo depois de ler o formulário (que já tem teto de bytes), sempre que ele traz algum arquivo, mesmo que o arquivo seja recusado em seguida, para um envio repetido de arquivos inválidos também chegar ao 429. Uma mensagem com vários anexos em que um falha ao gravar apaga os que já foram gravados. Acima do limite a resposta é 429 com "Você enviou muitos arquivos em pouco tempo. Tente de novo em alguns minutos." Em memória pelo mesmo motivo do limite de login do Better Auth: uma instância web. Reiniciar o servidor zera a contagem; com várias instâncias, vai para o Redis ou uma tabela (item 32). Código de erro novo `RATE_LIMITED` (429) em `@sellbridge/shared/errors`.

## 2026-10-15 · Previsão e atraso nas telas (item 22.b)

- O atraso de cada envio é calculado no servidor (`repositories/shipment-timing.ts`, regra de `shared/domain/shipment-delay.ts`) e chega pronto às telas: "Despacho atrasado", "Entrega atrasada" ou "Confirme a entrega". O "Enviado" que conta para o lembrete é o primeiro "Enviado" do histórico.
- Painel de envio ("Operar pedido" e página do pedido): "Despachar até" enquanto está com o fornecedor, "Entrega prevista" depois de enviado, e o aviso empilhado sob o status. A página do pedido mostra a previsão no próprio painel de envio, e não num passo do resumo (o painel já está na página; um passo repetiria a mesma data).
- Sino: `shipment_late` na aba Problemas, com o que fazer e link para o pedido; como a falta de estoque, "Limpar tudo" não esconde e some quando o envio anda.
- Junto: a linha "Gerar novo link / Revogar acesso" passa a quebrar no celular, e a grade da página do pedido ganhou `grid-cols-1` (rolava 100 px em 320 px, já antes desta parte).

## 2026-10-15 · Contato e prazos do fornecedor (item 21.a)

- **Três campos novos em `suppliers`** (migration 0029): `contact_email` (opcional, guardado em minúsculas), `accept_within_hours` (padrão 24) e `dispatch_within_hours` (padrão 48). O prazo vai de 1 a 720 horas (30 dias), e o de aceite não pode passar o de despacho. Um `check` no banco garante isso também. Os fornecedores que já existiam ficaram com 24 h e 48 h.
- **Só a equipe vê o contato:** as consultas do lojista (diretório, lista e catálogo) escolhem as colunas uma a uma e não trazem o e-mail. Um teste confere isso.
- **Os prazos contam a partir do encaminhamento.** Quem usa esses prazos é a 21.c (aceite atrasado e prazo de despacho quando o marketplace não manda data). O e-mail é usado na 21.b, atrás da flag do encaminhamento automático, até a decisão D6 (login do fornecedor).
- **Formulário:** bloco "Pedidos" no cadastro do fornecedor, separado da cobertura, para não conflitar com a etapa 7 do chat CPF, que tira a cobertura da tela.

## 2026-10-15: Prévia com todas as taxas e piso de preço (item 15.b)

- **A prévia é a conta do Financeiro:** catálogo, publicação em massa, Nova publicação, card do anúncio e Editar preço usam o modelo de taxa (`getFeeSchedule`, pré-carregado nos loaders de Catálogo, Publicações e Nova publicação). Aparece a linha "Taxa da SellBridge (x%)" quando `PLATFORM_FEE_BASIS_POINTS` > 0, e o frete entra na linha do marketplace quando `ESTIMATED_SHIPPING_CENTS` > 0.
- **Piso no servidor (E7):** um preço precisa cobrir o custo e todas as taxas, mais `MIN_MARGIN_PERCENT` (padrão 0: só proíbe vender com prejuízo). Vale ao criar, ao editar (também pela API pública) e na publicação em massa, que recusa o lote inteiro antes de gravar e diz qual produto. Mesmo código de erro (conflito) e mesmas palavras nos três caminhos e nas telas: "Com as taxas, o preço mínimo para não ter prejuízo é R$ X".
- **Na tela, antes de enviar:** a Nova publicação confere o piso antes do pedido e esconde os preços prontos que ficariam abaixo dele; Editar preço avisa "Abaixo de R$ X você tem prejuízo depois das taxas" e não oferece atalhos de margem abaixo da mínima; a publicação em massa mostra o problema e trava o botão.
- **Anúncios já publicados abaixo do novo piso** continuam no ar (pausar, retomar, sincronizar e reprocessar não conferem preço); só a próxima edição de preço precisa respeitar o piso.
- **Pendências aceitas:** a categoria do produto ainda não chega ao piso nem à prévia (as taxas por categoria estão vazias; entra com a tarefa da taxa real do Mercado Livre); se a busca do modelo falhar, as telas usam o padrão de 14% sem a taxa da SellBridge, e o servidor continua sendo a regra.

## 2026-10-15: Token do fornecedor fora das URLs e limite do diagnóstico por cliente (item 17, chat B)

- **O token do link só aparece no próprio link** (`/fornecedor/pedido/$token`, que é o que se compartilha). A leitura do envio pela página (`getSupplierShipmentFn`) passou de GET para POST, porque o GET de uma server function leva os dados na URL da chamada (histórico, proxies, logs de acesso). A etiqueta do marketplace sai por um formulário POST com o token no corpo (`lib/server/supplier-link-token.ts`, até 1 KB); uma URL com `?token=` (link antigo) é recusada sem ler o token. O revendedor continua abrindo a etiqueta por GET, com a própria sessão. Um teste lê os `*.functions.ts` e acusa qualquer server function que receba o token do fornecedor por GET.
- **Relatórios de erro do navegador** (`/api/diagnostics/errors`): 30 por minuto por cliente (o primeiro endereço do cabeçalho `CLIENT_IP_HEADER`, o mesmo do Better Auth) e 600 por minuto no total. Antes, um contador único de 60 deixava um cliente calar os relatórios de todos.

## 2026-10-15: Redirect só para caminho interno e loja em "Atenção" (item 19, chat B)

- **`redirect` do login e do onboarding** passa por `internalPathSchema` (`@sellbridge/shared/schemas`): só caminho deste site, começando com `/`, sem `//`, sem `\`, sem espaço ou caractere de controle, e que continua na mesma origem ao ser resolvido. Um valor que não passa é descartado e a tela segue para o destino padrão, sem página de erro. O mesmo valor também alimenta o `callbackURL` do Google.
- **Falha de renovação que não é de autorização** (timeout, 5xx do marketplace) não grava `status = "error"`: isso pausaria a sincronização e tiraria a loja da fila de renovação, que é justamente quem tenta de novo. A loja segue `connected` com o motivo em `lastError`, e a tela deriva o estado "Atenção" (`storeHealth`, em `@sellbridge/shared/store-attention`): ponto e chip âmbar, o motivo no lugar de "Conectada há…", números de 30 dias mantidos, e a loja sobe para o topo da lista. Some na próxima renovação bem-sucedida ou na reconexão, que limpam o `lastError`.
- `recordStoreError` só grava enquanto o refresh token que falhou ainda é o salvo, como `markStoreStatus` e `updateStoreTokens`: uma falha lenta de antes de uma reconexão não marca a conexão nova.
- A ficha do cliente no admin ainda mostra só o `status`; o estado "Atenção" lá entra com o item 24 (Saúde das lojas).

## 2026-10-15: CPF na entrada, fornecedor de qualquer lugar, uma loja por fornecedor (chat CPF, etapas 1 a 8)

Pedido do cliente nos áudios de 14/10: o SellBridge liga quem não tem estoque a quem tem, **em qualquer lugar do Brasil**, e não a fornecedores perto do lojista. Esta decisão substitui as de "Região" (2026-10-08), do fluxo de CEP e da visibilidade por cobertura (Fase 1) e as partes de região do 08.a e do cadastro do titular, que ficam acima só como histórico. Plano completo: [2026-10-14-cpf-fornecedor-por-loja.md](reviews/2026-10-14-cpf-fornecedor-por-loja.md).

- **Entrada:** o onboarding pede nome completo e CPF (passo 1, salvo na hora) e o fornecedor da primeira loja (passo 2, `tenant_profile.starter_supplier_id`, migration 0026). Não pede mais endereço nem CEP. **Um CPF por conta** (índice único parcial `tenant_profile_cpf_idx`, migration 0025); a equipe só vê "CPF informado" ou "pendente", nunca o número.
- **Sem trava por região:** catálogo, publicação, busca, API pública e sincronização não olham onde o lojista está. `sellableOnMarketplace` (`repositories/sql/sellable.ts`) é só produto ativo e fornecedor ativo; o motivo `outside_region` saiu. Estado e cidade do fornecedor viraram filtros em Fornecedores e no picker do onboarding.
- **Uma loja, um fornecedor:** `store_connections.supplier_id` (migration 0025). A loja nasce com o fornecedor escolhido em Lojas (`?fornecedor=` no início do OAuth, guardado em `oauth_states.supplier_id`, migration 0027) ou, na primeira, com o do onboarding; reconectar mantém o fornecedor. Publicar produto de outro fornecedor numa loja é recusado no app, na API (409) e no worker. Loja sem fornecedor (conectada antes da regra, com anúncios de vários fornecedores) fica "pendente": os anúncios seguem vendendo, mas não entra publicação nova até escolher.
- **Trocar o fornecedor de uma loja** (lojista em Lojas ou equipe no admin, que fica no histórico) mostra antes o impacto: os anúncios no ar do fornecedor anterior viram `paused` (o sync manda 0) e os da fila viram erro com o motivo. Nada é apagado; reativar só volta quando a loja vende de novo aquele fornecedor.
- **Admin:** Clientes mostra o fornecedor de cada loja, filtra por fornecedor e troca o fornecedor de uma loja; Fornecedores não tem mais cobertura, lista os lojistas vinculados e confirma o impacto antes de desativar. A saúde do cliente conta os passos "Dados" e "Fornecedor" no lugar de "Região".
- **O que ficou no banco sem uso:** a tabela `supplier_coverage` e as colunas de endereço de `tenant_profile` (cep, state, city, rua…). Nada lê nem grava; apagá-las fica para uma migration depois da validação com o cliente. O `cep_cache` e o domínio de CEP (`shared/domain/cep*.ts`) também ficaram sem chamadas no app.

## 2026-10-16: Encaminhar sozinho e e-mail ao fornecedor (item 21.b)

- **Flag `AUTO_FORWARD_ENABLED`** (worker, padrão `false`) até a decisão D6 (fornecedor com login). Desligada, nenhum job é criado e nada muda: o pedido pago espera o revendedor encaminhar, como antes.
- **Ligada:** quando um pedido chega pago (webhook do marketplace), o worker põe na fila `order-auto-forward` um job por pedido (`jobId` com o id do pedido; notificações repetidas não somam). O job encaminha **só o caso sem dúvida**: pedido pago, ainda não encaminhado, todos os itens com fornecedor ativo e todo fornecedor com e-mail de pedidos (21.a). O endereço vem do envio da venda no Mercado Livre; enquanto o ML ainda não criou o envio, o job tenta de novo (5 tentativas a partir de 1 min, cerca de meia hora) e depois desiste. Qualquer outro caso (item sem fornecedor, fornecedor sem e-mail, outro marketplace, loja desconectada, sem endereço) fica com o revendedor, sem aviso novo.
- **No histórico do envio** o primeiro passo fica "por SellBridge": "Pedido encaminhado automaticamente e enviado ao fornecedor por e-mail." (`SHIPMENT_ACTORS.sellbridge`).
- **E-mail ao fornecedor** (também no encaminhamento manual, quando o fornecedor tem e-mail): número do pedido, itens, os dois prazos na mesma unidade ("12 horas e 48 horas" ou "1 dia e 3 dias") e o link de 30 dias. **Não leva nome nem endereço do comprador**: ficam atrás do link, que expira. O diálogo mostra "Enviamos este link para o e-mail do fornecedor."
- **E-mail que falha não desfaz o encaminhamento:** o envio ganha no histórico "O e-mail ao fornecedor não foi enviado. Gere um novo link e envie a ele." e o revendedor compartilha o link à mão. Os logs levam só ids (nada de e-mail, endereço ou link).
- **Envio de e-mail compartilhado** em `@sellbridge/shared/mailer` (Resend, web e worker), e o layout em `@sellbridge/shared/email-layout` (saiu de `apps/web/src/lib/server`). O item 25 (central de notificações) troca o envio direto pela fila de canais.
- **Pendências aceitas:** um job perdido (Redis fora no instante do webhook) não é refeito pelo sweeper, e o pedido fica com o revendedor; o worker sem `RESEND_API_KEY` em produção recusa o e-mail e anota a falha no histórico.

## 2026-10-15: Erros do Mercado Livre em português, com o que fazer (item 13.a)

- **De onde vêm as regras:** a página oficial "Validações" (developers.mercadolivre.com.br/pt_br/validacoes, lida em 2026-10-15) dá o formato do erro (`cause[]` com `cause_id`, `type`, `code`, `references`, `message`) e a tabela de códigos. Só os códigos dessa tabela ganharam frase própria; nenhum foi inventado.
- **O que o revendedor lê:** "o que aconteceu. o que fazer.", no tom das mensagens de indisponível do item 08: atributos obrigatórios (com os nomes que o ML deu), preço mínimo da categoria em reais, fotos pequenas, título curto, marca não autorizada, GTIN recusado e outros. Só `type: "error"` bloqueia: avisos (`warning`) não aparecem. Até dois erros por mensagem. Código desconhecido: "O Mercado Livre recusou o anúncio: <palavras do ML>. Revise o anúncio e tente de novo.", com o trecho do ML cortado em 300 caracteres. Resposta sem `cause` mantém a mensagem de antes.
- **Códigos só no log:** `details.causes` do erro leva os códigos do ML; a tela nunca mostra código.
- **Caminho até a tela:** sem mudança no worker nem no card; o motivo gravado no alvo já é a mensagem do erro. A descrição que falha calada (B13) é a parte 13.b.

## 2026-10-16 · Aceite atrasado e prazos do fornecedor (item 21.c)

- **O prazo conta do encaminhamento mais recente** (`latestForwardedAt`, o maior "Encaminhado" do histórico do envio): reencaminhar um envio cancelado recomeça a contar. Sem migration.
- **Regra** em `shared/domain/shipment-delay.ts`: entra o "Aceite atrasado" (`accept_overdue`), para o envio ainda "Encaminhado" depois do prazo de aceite do fornecedor. Quando o marketplace não manda data de despacho, o "Despacho atrasado" passa a usar o prazo de despacho do cadastro. Os prazos do cadastro valem até a hora exata, e as datas do marketplace continuam valendo o dia inteiro. Se o despacho também passou, ele aparece no lugar do aceite.
- **Telas:** o selo "Aceite atrasado" aparece na lista, na página do pedido e no sino ("{fornecedor} ainda não aceitou o pedido. Fale com o fornecedor."). O painel do envio mostra "Aceite até" e "Despachar até" com hora ("amanhã às 09:00", `formatDeadline`) para o revendedor e na página do fornecedor. A data de despacho do ML continua só com o dia.

## 2026-10-16: Saúde da loja (item 24.a, chat B)

- **Menu da loja em /lojas** ganhou "Saúde da loja": última sincronização (o `synced_at` mais recente dos anúncios da loja), último aviso de pedido do marketplace (`store_connections.last_webhook_at`, migration 0030) e o acesso. A validade do token não aparece como data: no Mercado Livre ele dura 6 horas e renova sozinho, então a linha diz "Em dia, renova sozinho", "Renovação falhou, tentaremos de novo" ou pede para reconectar.
- **Último aviso de pedido:** `webhook_events` não guarda a loja; o worker grava `last_webhook_at` quando resolve a loja de um evento de pedido (conectada ou aguardando reconexão), com o horário em que o evento chegou. Só anda para frente e no máximo uma vez por minuto, sem mexer no `updatedAt` (o sino data o problema da loja por ele), e uma falha ao gravar só vai para o log: nunca segura o pedido. Tópicos que não são de pedido não identificam a loja hoje, por isso o rótulo fala em pedido.
- **Leitor de tela:** um menu só percorre os itens, então o botão "Opções de…" leva o resumo da saúde como descrição acessível.
- **Ficha do cliente no admin:** cada loja mostra o mesmo chip ("Atenção" inclusive) e os mesmos fatos numa frase corrida embaixo da linha, para o suporte ler o que o revendedor lê.
- Partes seguintes: 24.b (pausar os anúncios ao desconectar, marcado por padrão) e 24.c (e-mail de loja expirada, depois que a 21.b do principal levar o mailer para `@sellbridge/shared`).

## 2026-10-16: Desconectar pausa os anúncios por padrão (item 24.b, chat B)

- O diálogo de desconectar a loja traz "Pausar os anúncios desta loja no marketplace", marcado por padrão (decisão do ⏸1: o padrão mais seguro). Um anúncio que continua ativo depois da desconexão vende sem sincronizar estoque.
- Antes de apagar os tokens, o servidor manda estoque zero para cada anúncio publicado da loja, um por vez, com teto de 20 s para a pessoa não ficar presa no diálogo, e marca como pausados os que o marketplace aceitou. Uma falha nunca impede a desconexão: o aviso diz quantos anúncios continuam ativos e pede para pausar direto no marketplace. Depois de reconectar, a pessoa reativa os anúncios em Publicações.
- A desconexão feita pelo admin na ficha do cliente continua sem pausar (fica em "Refinar depois").

## 2026-10-16: E-mail de loja expirada fica com a central de notificações (item 24.c, chat B)

- A 24.c (03b4410, e-mail direto do job de renovação) foi revertida. O 25.b do chat E (3a2a29a) já gera o aviso `store_expired` em toda expiração (`markStoreStatus`), e o despachante manda o e-mail conforme as preferências de cada pessoa. Com os dois, o dono receberia dois e-mails.

## 2026-10-16: Descrição que não chegou ao marketplace (item 13.b)

- **O anúncio continua no ar:** a descrição é enviada depois de o item existir; se o marketplace recusa, a publicação não falha (o item existe de fato), mas o erro (traduzido pela 13.a) fica no alvo (`listing_targets.description_error`, migration 0032) e o card mostra "Descrição não enviada" com o motivo e "Reenviar descrição".
- **Reenvio:** pelo job de sincronização que já roda (`stock-price-sync`), sem fila nova: até 3 tentativas automáticas (aprovado no ⏸1), depois só o botão, que zera as tentativas e pede a sincronização na hora. No Mercado Livre o reenvio é `PUT /items/{id}/description?api_version=2` (a página oficial "Descrição de produtos": POST só cria; um segundo POST é recusado).
- **Tela atualizada sozinha:** a lista de Publicações continua consultando até 5 minutos depois de uma falha ou de um pedido de reenvio, e o aviso some sem recarregar.
- **Mock:** título com "[sem descricao]" publica e recusa a descrição; reenvio com "[descricao recusada]" é recusado (para testes).

## 2026-10-16: Riscos da assinatura (item 16, chat D)

- **Stripe sem trava de linha (16.a, N5):** o checkout cria o customer fora de transação (a chave de idempotência garante um só) e serializa os checkouts da organização com `pg_try_advisory_xact_lock`, que não segura linha; o segundo pedido simultâneo recebe 409 "Já estamos abrindo o pagamento". O webhook lê o Stripe antes de abrir a transação; para dois webhooks que correm juntos vale a **leitura mais recente**, gravada em ms em `last_event_created` (os valores antigos, em segundos, são sempre menores). Renomear a coluna fica para uma migration de limpeza.
- **Cota por loja de destino (16.b, N7):** `PENDENTE CLIENTE (D10)`. A cota de anúncios conta `listing_targets` vivos (status diferente de `error`), inclusive os de lojas desconectadas (voltam ao ar na reconexão, que só checa o limite de lojas): um anúncio publicado em duas lojas ocupa duas vagas. "Reprocessar" pede vaga para cada alvo com erro que volta à fila (achado da revisão independente). Na prática o Gratuito (25) fica menor para quem publica em várias lojas; os números de cada plano entram com a matriz do 31.
- **Produção sem Stripe (16.b, N8):** com `NODE_ENV=production`, o web não inicia sem as quatro variáveis do Stripe, a menos que `BILLING_UNLIMITED=true` (modo explícito sem limites).
- **Carência do `past_due` (16.b, N9):** `BILLING_PAST_DUE_GRACE_DAYS`, padrão 7 (aprovado no ⏸A). O webhook grava em `period_end` o menor entre o fim do período e o início do período mais a carência; `past_due` conta como pago até lá. Aviso "Pagamento da assinatura pendente" no painel (Precisa de você) e em `/assinatura`, com o último dia.
- **Revisão independente:** corrigidos "Reprocessar" sem checar a cota, vagas liberadas ao desconectar a loja, `observedAt` carimbado depois da leitura (passa a ser antes) e portal/expiração de checkout sem limite de tempo; a trava consultiva usa duas chaves (`hashtext('billing-checkout')`, `hashtext(tenant)`).

## 2026-10-16 · Central de notificações (item 25, chat E)

- **Canais:** no app (o sino, que continua lendo os dados ao vivo), e-mail e push. E-mail e push passam pela tabela `notification_deliveries` (migration 0033), uma linha por pessoa, canal e fato, com `dedupe_key` única ("order:<id>:paid"): o mesmo fato avisa uma vez. O worker (`notification-delivery`, a cada 10 s) pega as entregas com `SKIP LOCKED`, como os webhooks de saída, e tenta de novo em 1 min, 5 min, 30 min e 2 h; depois fica "failed". Push ainda não tem provedor: a entrega fecha como "skipped" e a tela não oferece o canal.
- **O texto é montado na hora do fato** (`shared/domain/notification-events.ts`) e guardado com a entrega; o link é sempre um caminho interno (o worker junta com `APP_URL`). E-mail no layout HTML de `@sellbridge/shared/email-layout`.
- **Eventos:** venda paga (valor e "organize seu pagamento ao fornecedor"), envio atrasado, pedido entregue (e-mail desligado por padrão, sem entrada no sino), loja desconectada, erro de publicação (só a tentativa final) e resposta do suporte. O aviso entra na mesma transação da mudança, para todos os membros da loja.
- **Não é notícia:** venda paga ou entregue com mais de 24 h (a importação de uma loja nova não manda 400 e-mails) e atraso que começou há mais de 3 dias. Um aviso com texto inválido é descartado com log e nunca desfaz o pedido, a loja ou o anúncio.
- **Preferências** por pessoa (não por loja), evento e canal, em `notification_preferences`; sem linha vale o padrão do evento. Perfil › Notificações tem "No app" e "E-mail". Desligar "No app" esconde aquele tipo do sino e da contagem.
- **Fase 2:** WhatsApp e telefone com consentimento (D9), provedor de push.

## 2026-10-16: E-mail confirmado antes de uma loja nova (item 26.b, chat D)

- O cadastro manda o link de confirmação (`sendOnSignUp: true`); quem entra pelo Google já chega confirmado.
- **Loja nova** só é salva com o e-mail de quem conecta confirmado: sem isso, a volta do OAuth leva a `/lojas?erro=email_not_verified` ("Confirme seu e-mail antes de conectar uma loja nova…"). **Reconectar** uma loja que a conta já tem (não desconectada) nunca espera a confirmação, para não travar contas antigas.
- O guia de configuração ganhou a etapa "Confirme seu e-mail" (antes de "Conecte uma loja"), com "Reenviar e-mail"; conta que já tem loja passa direto por ela.

## 2026-10-16: Publicação em massa com as regras do fluxo individual (item 14.a)

- **Mesmas regras nos dois fluxos:** `shared/domain/bulk-publish-plan.ts` decide, produto a produto, o que sai num lote: título e descrição pelos mesmos schemas da publicação individual, estoque e "já publicado". Antes a massa publicava título cortado e descrição crua sem validar (B16).
- **Sem estoque não publica (E8):** o servidor recusa, nos dois fluxos, produto sem unidades vendáveis, descontando o estoque de segurança que a sincronização já guarda (`STOCK_SAFETY_UNITS`, agora lido também pela web; aprovado no ⏸1). Antes só a tela escondia o botão.
- **Resultado honesto (E12):** a massa publica os válidos e devolve os pulados com o motivo (`already_published`, `out_of_stock`, `invalid_title`, `invalid_description`, `unavailable`); o aviso diz "fora: 2 já publicado, 1 sem estoque". Se nenhum produto pode sair, o lote é recusado com os primeiros nomes e motivos. O piso de preço e o teto de R$ 1.000.000,00 continuam recusando o lote inteiro (dependem da regra que o revendedor escolheu). A tela completa do resultado e o progresso são as partes 14.b e 14.c.

## 2026-10-16: Exportar e excluir os próprios dados (item 30.a, chat B)

- **Exportar** (`/api/conta/exportar`, Perfil › Seus dados): um JSON com cadastro, titular (com o CPF, que é da própria pessoa), lojas sem tokens, anúncios, pedidos e itens sem o nome do comprador (dado de terceiro), chamados sem as notas internas da equipe, chaves de API sem o hash, sessões sem o token e preferências de aviso. Recusado durante o "entrar como cliente"; até 3 por hora por conta, em memória.
- **Excluir** (rota `/delete-user` do Better Auth, ligada com `beforeDelete`): sempre com a senha (o Better Auth aceitaria só uma sessão recente) e nunca por link; bloqueada durante o "entrar como cliente"; recusada para a equipe e o dono da plataforma. Antes de apagar o usuário: as organizações em que a pessoa é a única dona vão junto, nesta ordem: cliente da Stripe apagado (cancela a assinatura; se falhar, nada é apagado), lojas conectadas desconectadas com os anúncios pausados (como na 24.b), organização apagada (tudo cascateia) e arquivos de anexos e da foto removidos do disco. Organização com outro dono fica com ele.
- **Falhas no meio:** o cliente da Stripe é esquecido logo depois de apagado (e um "cliente já apagado" conta como feito), então uma exclusão repetida depois de um passo que falhou segue em frente. As pausas das lojas têm um orçamento total de 30 s; depois dele, as lojas restantes são desconectadas sem pausar, para a pessoa não ficar presa no diálogo. `/delete-user` tem limite próprio de 5 tentativas por minuto (em produção), contra quem tenta adivinhar a senha com uma sessão roubada.
- **Histórico de auditoria da equipe:** desde a migration 0038 (chat E), `admin_audit_events.user_id` vira `null` quando a conta é excluída, em vez de apagar o evento. O que fica é só o registro do que a equipe fez (ação, papel dado, bloqueio, ids internos de loja e fornecedor), sem e-mail, nome, CPF nem vínculo com a pessoa, ou seja, dado anonimizado. A tela de exclusão não promete apagar esse histórico; ela lista pedidos, anúncios, chamados e cadastro, que continuam sendo apagados.
- **Pedidos:** apagados com a conta (decisão do ⏸A). Se o cliente decidir guardar pedidos anonimizados por prazo fiscal, entra como ajuste.
- Contas que entram só com Google não têm senha: o card manda pedir a exclusão pelo Suporte (fica em "Refinar depois").

## 2026-10-16: Senha vazada (item 30.c, chat B)

- Cadastro, troca, redefinição e criação de senha recusam uma senha nova que aparece em vazamentos conhecidos (Have I Been Pwned), com a mensagem "Essa senha já apareceu em vazamentos de dados na internet. Escolha outra." Só os 5 primeiros caracteres do SHA-1 saem do servidor (k-anonimidade, com padding).
- Se o serviço falha ou demora mais de 3 s, a senha passa e a falha vai para o log (decisão do ⏸A). Por isso não usamos o plugin `haveIBeenPwned` do Better Auth: ele bloqueia o cadastro quando o serviço cai e não tem tempo limite.
- `LEAKED_PASSWORD_CHECK` (`auto`, `on`, `off`; padrão `auto` = só em produção), para os testes e o desenvolvimento local nunca dependerem do serviço externo.

## 2026-10-16: Progresso da publicação em massa (item 14.b)

- **Estimativa pelo ritmo, não pela duração:** o tempo restante é o intervalo médio entre jobs concluídos vezes o que falta. O worker publica vários ao mesmo tempo, então somar a duração de cada job prometeria bem mais tempo do que resta. Sem nenhum concluído, a tela diz "calculando o tempo restante…".
- **100% só no fim:** a porcentagem é arredondada para baixo (199 de 200 = 99%).
- **Falha conta como terminada só quando é definitiva:** a falha que o worker ainda vai tentar de novo fica como pendente, e a barra não para antes da hora.
- **Sem migration:** o andamento sai de `listing_targets` (`status`, `createdAt`, `publishedAt`, `updatedAt`), pelos ids que a publicação em massa devolve.

## 2026-10-16: Resultado da publicação em massa no diálogo (item 14.c)

- **O diálogo acompanha o lote até o fim:** depois de "Publicar" ele não fecha nem leva à lista; mostra o andamento e, no fim, quantos anúncios foram ao ar, quantos falharam (o motivo fica em Publicações) e quais produtos ficaram fora, com o motivo. Fechar antes não para nada: a publicação continua no worker.
- **A seleção é limpa ao fechar depois de um lote**, para a próxima abertura não repetir produtos já publicados.

## 2026-10-16: Dados da conta e aceite de termos (item 26.a, chat D)

- **Dados da conta (L2):** o passo "Seus dados" pede nome completo, CPF e **telefone com DDD** (obrigatório, só dígitos; celular com 9 ou fixo de 2 a 5). "Vendo como empresa (CNPJ)" abre CNPJ (dígitos verificadores da Receita) e razão social; desmarcado, a empresa é apagada. Colunas `phone`, `cnpj` e `company_name` em `tenant_profile` (migration 0037). Contas antigas ficam com telefone vazio até editarem os dados; o passo continua contando como feito com nome e CPF.
- **Aceite de termos (L4):** tabela `terms_acceptances` (pessoa, versão, data), só de inserção. A versão em vigor é `TERMS_VERSION` (`shared/domain/terms.ts`, data da publicação). O cadastro tem a caixa obrigatória "Li e aceito…" e grava o aceite logo depois de criar a conta. Quem entra sem aceite da versão em vigor (Google, contas anteriores, termos novos) vai para `/aceitar-termos` antes de qualquer página do app (aprovado no ⏸A: vale para os usuários atuais). Uma visita de admin ("Entrar como cliente") nunca aceita pelo cliente (`acceptTermsFn` bloqueada e o portão não pede).
- **Seed:** as contas demo e admin nascem com o aceite gravado.
- **Exportação (LGPD):** a exportação da conta passa a levar telefone e empresa do titular.

## 2026-10-16: Perfil por aba na URL (perfis, fase 1, etapas 0 e 3)

O tenant vinha só de `session.activeOrganizationId`, a mesma em todas as abas: trocar de perfil numa aba mudava as outras. Agora cada aba tem o próprio perfil em `?perfil=<slug>`, mantido em todos os links por `retainSearchParams` no layout `_app`.

Spike no TanStack Start 1.169: o middleware de função com `.client()` roda em toda chamada, inclusive durante o SSR (no servidor, sem `window`); e no SSR a função de servidor recebe a própria requisição da página em `getRequest()`. Por isso a ordem de resolução é: cabeçalho `x-sellbridge-profile` (chamadas do navegador) → `?perfil=` da URL da requisição (SSR, downloads, OAuth, anexos) → perfil ativo da sessão → primeiro perfil. Perfil pedido que não é da conta é recusado (403), nunca trocado por outro.

- O layout grava o perfil da aba antes de qualquer chamada da navegação, porque durante uma navegação `window.location` ainda mostra a página anterior; prefetch (passar o mouse num link) não muda o perfil da aba.
- Página sem `?perfil=` recebe o da sessão por redirecionamento, para F5 e link copiado abrirem o mesmo perfil.
- Link de perfil fora da conta vai para `/outro-perfil`, com o caminho de volta.
- O perfil ativo da sessão só muda numa troca explícita; ler outro perfil numa aba não o altera.
- Links abertos pelo próprio navegador (etiqueta, exportação, anexos, OAuth) levam `?perfil=` lido da URL da página, igual no SSR e no navegador; uploads `fetch` levam o cabeçalho.
- O tipo do perfil (vendedor ou fornecedor) é o do perfil da aba, não o da sessão: funções e rotas de vendedor (etiqueta, exportação, OAuth) recusam com 403 uma aba num perfil de fornecedor, e o painel do fornecedor confere o fornecedor do perfil da aba.

## 2026-10-20: Novo chamado guiado (MVP do suporte)

O formulário de chamado pedia tema, assunto e descrição livres, e o cliente não sabia o que escrever. Agora são três passos no mesmo card: tema → o que está acontecendo → uma pergunta guiada com exemplo. Tudo o que o cliente lê fica em `packages/shared/src/domain/support-topics-*.ts`, um arquivo por perfil (revendedor e fornecedor).

- O servidor deriva a prioridade (normal ou alta) e o assunto ("{situação}: {item ou começo da descrição}") a partir do tema e da situação; o cliente não escolhe urgência nem escreve assunto.
- Ids de situação são estáveis: só o rótulo muda. O servidor recusa tema que o perfil não tem e situação que não é do tema.
- Todo tema com situações termina em "Outro problema" (id `other-issue`), que repete a pergunta do tema, pede 40 caracteres como "Outra coisa" e dá ao chamado o assunto do tema.
- Fornecedor: os produtos dele ficam no tema `listing` até o catálogo ganhar um tema próprio, sem migração no MVP.
- Prazo prometido em dias úteis ("até 1 dia útil"), nunca em horas: a meta interna ainda é em horas corridas.
- Escolhas são botões, não radios: a seta do radio já escolhe, e escolher abre o próximo passo. As setas só movem o foco.
- Anexos: cada arquivo é avaliado sozinho (um arquivo ruim não recusa o lote), com motivo em português simples, miniatura sem corte, colar e arrastar print. Vale também para a resposta do chamado.

Fica para a fase 2: seletor de itens com busca (hoje o item vem pelo atalho da tela do pedido, loja ou anúncio), rascunho salvo, diagnóstico e aviso de chamado duplicado, coluna `situation` e tema `catalog` (migração), horário comercial com feriados, 4 status para o cliente com as 3 ações de envio do admin, tela de confirmação, linha do tempo, avaliação 👍/👎, reabrir em Y dias, resumo do cliente e filtros no admin, métricas do funil, botão fixo no rodapé do celular e o texto "Minha loja conectada" com o nome do marketplace quando o cliente pedir.

## 2026-10-21: Chamado na visão do cliente (estados e veredito)

Uma linha de status cobre as situações que os 3 status escondem: esperando, atrasado, respondido (com a data do encerramento automático), encerrado por alguém e encerrado por falta de resposta. A promessa é sempre "Respondemos em até 1 dia útil": a meta da equipe conta horas corridas, e um horário prometido à noite seria quebrado de manhã; quando a meta passa, a página admite o atraso em vez de mostrar uma hora no passado. "Não" envia "Ainda não resolveu." na hora e devolve o chamado à fila, porque só preencher a caixa deixava o chamado respondido, e ele fechava sozinho em 7 dias com o cliente achando que tinha avisado. "Sim, resolveu" tem 5 s para desfazer. Painel lateral e respostas rápidas saem da visão do cliente.

## 2026-10-22: Só produtos de fornecedores (PR #97)

O revendedor vende só produtos de fornecedores. Sai "Meus produtos" do revendedor, com bloqueio também no servidor. Nada é apagado, e os anúncios antigos continuam sincronizando.

## 2026-10-22: Um fornecedor por loja (PR #96)

Cada loja tem um fornecedor. O catálogo mostra só o fornecedor da loja escolhida; uma loja sem fornecedor mostra o catálogo vazio com um aviso. O diretório `/fornecedores` continua aberto para escolher ou trocar o fornecedor. O botão "Publicar" fica desativado quando o fornecedor não pertence a nenhuma loja da conta.

## 2026-10-22: Comentário da avaliação do fornecedor só para a moderação (PR #84)

O comentário da avaliação do fornecedor é lido só pela moderação (admin e supervisor), na página `/admin/avaliacoes`. A nota e os motivos continuam contando na pontuação. O autor exporta o próprio comentário (direito de acesso da LGPD).

## 2026-10-22: Suporte entra na conta do cliente (PR #85)

- Atendente e supervisor só entram com chamado aberto; um chamado reaberto pela equipe não conta.
- O admin entra em qualquer conta.
- Ninguém entra em conta da equipe.
- A visita ao fornecedor abre no painel dele, e as ações sensíveis ficam bloqueadas.

## 2026-10-22: Horário do suporte (PR #89)

O horário exibido é todos os dias, das 8h às 18h, horário de Brasília. Fora do horário aparece um aviso, mas o chamado continua podendo ser aberto.

## 2026-10-22: Vitrine da Shopee (PR #90)

O sistema envia 1.000 unidades fixas (configurável em `SHOPEE_SHOWCASE_UNITS`) mais as unidades reais, e envia 0 quando as reais acabam. Fica inerte até existir o conector da Shopee. Pedido acima do estoque fica com o suporte.

## 2026-10-22: Proibido trocar contato entre revendedor e fornecedor (PRs #87 e #92)

Telefone, e-mail, WhatsApp e redes sociais são recusados no servidor em instruções, endereço, ocorrências, rastreio, mensagens do pedido, marca, produtos e planilha. Cada tentativa vai para a auditoria, sem o texto.

## 2026-10-22: Mensagens do pedido entre revendedor e fornecedor (PR #94)

- O revendedor recebe sino e e-mail; o fornecedor recebe só e-mail, sem o texto.
- No máximo 1 e-mail a cada 15 minutos por envio e por autor, com um aviso no fim da janela.
- Não é gerado link novo para fornecedor que só tem o link.

## 2026-10-22: Flags manuais do fornecedor (PR #91)

Motivos fixos, validade de 90 dias, contador "X de 3", contestação por chamado e nenhuma punição automática. A rota `/admin/fornecedores/:id/flags` fica aberta a toda a equipe; só admin e supervisor aplicam ou retiram.

## 2026-10-22: Regras de ouro e terceira flag (PR #108)

Cinco regras de ouro do fornecedor (`@sellbridge/shared/supplier-golden-rules`); cada motivo de flag aponta a regra que quebra ("Outro" não tem regra). Três flags e fora: a flag que seria a 3ª ativa de um fornecedor ativo pede confirmação a quem aplica e, confirmada, desativa o fornecedor pelo mesmo mecanismo da ficha (`setAdminSupplierActive`, que pausa os anúncios), na mesma transação. Nada acontece sozinho; só um administrador reativa.

## 2026-10-22: Lugares fixos para novidades no sino (PR #93)

O sino reserva 5 lugares fixos para novidades quando os problemas abertos lotam o sino.

## 2026-10-22: Fica para a fase 2 (reunião do MVP)

Nota fiscal e Bling, endereço completo do revendedor, conector da Shopee, IA no suporte, vídeo, rastreio público, flags automáticas, prazo do suporte contado em horário comercial, sino do fornecedor, tela de envios da equipe e anexos nas mensagens.

## 2026-10-25: Desempenho do suporte

A página `/admin/chamados/metricas` passa a se chamar "Desempenho do suporte". O acesso fica dentro de Chamados, com o seletor "Fila · Desempenho", e não ganha aba própria no menu: o modo admin já tem 12 abas. As regras de medição ficam em `@sellbridge/shared/support-performance`, testadas:

- **Quem resolveu** é o autor da última resposta pública da equipe antes do encerramento, contando só respostas depois do encerramento anterior. Isso vale também no encerramento automático. Reabrir e fechar de novo sem resposta nova não credita ninguém. A nota vai para quem resolveu o encerramento avaliado.
- **Voltou** quando o chamado é reaberto em até 7 dias, ou quando o mesmo cliente abre o mesmo tema e situação sobre a mesma loja, anúncio ou pedido. Sem referência em comum não conta, porque pode ser outro pedido.
- **"Sem reabrir" só conta encerramentos com mais de 7 dias**, que já tiveram a janela inteira para voltar.
- **A comparação é justa**: o "sem reabrir" de cada pessoa é comparado com o que a equipe consegue na mesma mistura de assuntos, considerando só os encerramentos feitos por alguém da equipe.
- **"No prazo" da equipe** inclui os chamados nunca respondidos cujo prazo já passou.
- **Taxa de avaliação** = notas de encerramentos do período ÷ encerramentos do período, nunca acima de 100%.
- **O período usa dias inteiros de Brasília**: "7 dias" vai de hoje até seis dias atrás, a partir da meia-noite, e a primeira semana começa no primeiro dia do período.
- **Tempos** usam a mediana, em horas corridas, igual ao prazo.
- **Amostra mínima de 5**: vale para resolvidos, para cada taxa da pessoa, para o "Melhor resultado" e para "Precisa de treino em". Abaixo disso, não há cor nem julgamento.
- **Em experiência** marca atendentes e supervisores com menos de 90 dias, contados a partir de `user.createdAt`. Administradores nunca ficam em experiência.
- O chamado guarda a situação escolhida no formulário guiado (`tickets.situation_id`).

## 2026-10-24: Início do fornecedor com vendas e logística (item 38)

- **O Início é o painel do revendedor com os números do fornecedor.** Mesma frase de resumo, filtro de período, indicadores, gráfico (Evolução, Acumulado e um tipo novo, Por produto), exportação e "Precisa de você". Composição, Cascata, Margem e "Custo pendente" ficam de fora, porque dependem do lucro do revendedor.
- **Privacidade básica.** O fornecedor vê o que recebe (`unit_cost_cents × quantity`) e quantos revendedores venderam, nunca o nome deles, a loja, o comprador ou o preço de venda. O CSV segue a mesma regra. Revisar com o feedback dos fornecedores.
- **Venda conta a partir de paga.** O filtro "Situação" tem "Todos, sem cancelados" (padrão: pago, enviado, entregue), "Em andamento", "Entregues" e "Cancelados e devolvidos". Pedido não pago nunca entra.
- **"Seus pedidos" mistura agora e período, com rótulo.** Esperando aceite, Separando e Enviados contam o que está aberto agora (os mesmos números de Pedidos e do contador do menu); "Entregues no período" e "Devolvidos no período" contam os pedidos do período.
- **"Acabando" é o estoque disponível que dura até 14 dias** no ritmo dos últimos 30 dias (`stockDaysLeft`).
- **Menu:** Início, Pedidos (com o número esperando aceite), Produtos, Desempenho, Marca. "Importar produtos" virou botão em Produtos. A lista de tarefas antiga saiu do Início; os pedidos se resolvem em Pedidos.
- Fica de fora: ranking por tamanho e cor (o cadastro não guarda variação).

## 2026-10-27: Relatório mensal com gráficos e planilhas por perfil

Revendedor, fornecedor e administração ganham o mesmo modelo de relatório (`MonthlyReport`), com a página que vira PDF pela impressão e planilhas CSV ao lado. O download tradicional do revendedor continua igual no menu "Baixar".

- **Período**: mês (`mes=AAAA-MM`) ou intervalo (`de`/`ate`), em dias inteiros de Brasília. Um intervalo que é um mês inteiro volta para o modo mês. O mês atual é "parcial" e é comparado com os mesmos dias vividos do mês anterior.
- **Mês fechado não muda**: o primeiro acesso depois que o mês fecha guarda os números em `report_snapshots` (migration 0055). Daí em diante, a tela e o PDF leem o que foi guardado. Não há job no dia 1º: guardar na primeira leitura dá o mesmo resultado sem processar quem nunca abre o relatório. Um snapshot de versão antiga é recalculado na hora e o guardado não é tocado.
- **Planilhas**: mesmo formato do export financeiro (`;`, vírgula decimal, BOM, proteção contra fórmula, horário de Brasília) e limite de 20 mil linhas.
- **Alternativas descartadas**: gerar PDF no servidor (exigiria um navegador headless no deploy) e um job agendado para o fechamento (o mesmo efeito com mais peças).
- **Revisar se**: o relatório passar a ser enviado por e-mail automático (aí o job no dia 1º passa a valer a pena).

## 2026-10-27: Rastreio por perfil (revendedor, fornecedor, equipe e comprador)

Um cartão de rastreio só (`TrackingParcel`) para todos, com o histórico juntando as etapas do SellBridge e os passos da transportadora; o que cada um pode fazer vem em `actions`. O fornecedor vê só os pacotes dele e nunca o nome da loja do revendedor. A equipe lê todos os clientes em `/admin/envios` com a permissão nova `shipments.view` (atendente, supervisor e admin), só leitura. O comprador recebe `/rastreio/<token>`: o token é um HMAC do id do pacote com `BETTER_AUTH_SECRET`, então pedir o link de novo dá o mesmo link; no banco fica só o SHA-256 (`order_shipments.buyer_token_hash`). A página mostra a loja, a cidade e as etapas com palavras do comprador, nunca o fornecedor nem o endereço. Código corrigido depois do envio vira etapa ("Código corrigido de X para Y"), não mensagem. "Não entregue" e "Devolvido" vindos do marketplace avisam revendedor e fornecedor (`shipment_problem`).

Alternativas descartadas: token aleatório guardado em hash (cada pedido de link invalidaria o anterior que o comprador já tem); tela de rastreio separada por perfil (três telas divergiriam).

Revisar se: o segredo do Better Auth for trocado (todos os links de comprador mudam) ou se ligarmos a API dos Correios/Melhor Envio (os passos aparecem sozinhos pelo `CarrierTrackingProvider`).

## 2026-10-28: Desempenho do fornecedor no jeito do Início, com devoluções (PR #150)

O Desempenho do fornecedor vira um cartão só, como o Início: a cor da conta ao lado do score público, uma faixa com as cinco métricas e, abaixo, os pedidos da métrica escolhida com foto, loja e atraso. Devoluções entram como quinta métrica: pacotes devolvidos entre os que o comprador recebeu, verde até 2% e vermelho acima de 3%, a linha em que o score público começa a perder pontos (mesma regra dos cancelamentos). Nas notas baixas aparecem os motivos marcados, nunca o comentário, que segue só para a moderação.

## 2026-10-26: Venda de loja sem acesso entra pela busca na reconexão

Antes, o aviso de venda de uma loja expirada ou com erro ficava sem processar, e a varredura o tentava de novo a cada 5 minutos por 24 horas, à espera da reconexão. Como o aviso do Mercado Livre só traz o identificador público do app, qualquer pessoa podia empilhar avisos falsos que nunca eram apagados (a limpeza só apaga avisos processados) e atrasavam a recuperação de avisos verdadeiros (auditoria de segurança de 26/10).

- O aviso de loja sem acesso é fechado na hora, com o motivo e o id da loja na nota, e sai na limpeza de 30 dias como qualquer outro. A regra de nunca apagar aviso não processado continua.
- Quando a loja volta (OAuth de uma loja expirada ou com erro), o site pede ao worker a busca das vendas no marketplace desde o primeiro dia da loja, limitada a 30 dias (`orderCatchUpSince`), com o token novo (`listOrders`, até 1000 pedidos). O job roda na fila de webhooks para não mexer no `index.ts` do worker.
- Na mesma busca, os avisos fechados daquela loja desde a mesma data são conferidos mais uma vez com o token novo (no máximo 500, os mais recentes; `MAX_HELD_EVENTS_CHECKED`), e a nota muda, então nenhum é conferido duas vezes. Em produção, isso cobre as vendas que a listagem não devolve (além das 1000); nos testes E2E, cobre o dublê de teste do Mercado Livre, que não lista vendas. Só a resposta definitiva do marketplace fecha o aviso com o motivo; uma falha que vale repetir (limite, marketplace fora do ar, token recusado) deixa o aviso como estava e faz o job tentar de novo. Decisão do Guilherme em 26/10: "Pode fazer a opção A".
- Pedido já salvo só é atualizado; pedido pago é encaminhado uma vez (job por pedido). A recuperação passa de 24 horas para até 30 dias.
- Descartado: apagar avisos não processados depois de 30 dias (quebraria a regra de inspeção) e limitar avisos por loja (perderia vendas reais de loja com muito movimento).
- A conexão da loja não espera a busca: se o pedido do job falhar, a loja fica conectada e o log `store.order_catch_up_not_queued` guarda a loja e a data.

## 2026-11-10: NF-e pelo Bling do fornecedor, direto para o comprador (modelo A)

Decisão do Guilherme em 10/11/2026: "Vamos de modelo A, mas lembrese da decisão para caso preciso trocar para o modelo B".

- **Modelo A (feito agora):** o fornecedor emite pelo Bling dele uma NF-e de venda só, com o comprador do marketplace como destinatário e o endereço de entrega no próprio destinatário (sem o grupo "local de entrega"). O revendedor emite à parte, fora do SellBridge, só a nota de serviço da comissão.
- **Como roda:** o worker (`erp-invoice-issue`, a cada 2 minutos) abre uma nota para cada pacote novo de fornecedor com o Bling conectado e a emissão ligada (`supplier_erp_connections.invoice_enabled_at`; pacotes de antes de ligar ficam de fora). Para cada um: lê o CPF/CNPJ do comprador no canal (Mercado Livre, `/orders/billing-info`), acha ou cria o contato no Bling, cria o pedido de venda (`numeroLoja` = número do pedido no marketplace, itens pelo SKU = `codigo` do Bling, preço pago pelo comprador), gera a NF-e, confere o CFOP de cada linha e só então manda para a SEFAZ. Número, chave, série, situação e link do DANFE ficam em `shipment_invoices`. Cada id do Bling é salvo assim que sai, então uma nova tentativa continua de onde parou.
- **CFOP, sempre configuração:** 5102 dentro do estado; fora do estado, 6108 para comprador sem inscrição estadual (pessoa física ou empresa isenta) e 6102 para empresa com inscrição estadual. Os três ficam nos padrões fiscais da Marca (`cfopInState`, `cfopOutOfStateConsumer`, `cfopOutOfState`); o produto pode trocar o de dentro do estado e o de empresa. Perfis salvos antes leem 6108 como padrão de consumidor final.
- **O Bling escolhe o CFOP pela natureza de operação dele.** O pedido de venda da API não leva CFOP por item, então a nota gerada é conferida antes do envio: se uma linha vier com outro CFOP, a nota não vai para a SEFAZ e o fornecedor vê o que ajustar (natureza no Bling ou CFOP na Marca).
- **Falhas:** Bling fora do ar ou ocupado tenta de novo (2 min, dobrando, até 1 h, 8 vezes); recusa do Bling, CPF ausente, NCM faltando, produto fora do Bling ou Bling desconectado param a nota com a explicação em palavras do fornecedor, e ele pede para tentar de novo.
- **Fora desta versão:** cancelamento, nota de devolução e edição de nota (feitos no Bling). Canais sem CPF do comprador (hoje, todos menos o Mercado Livre) param a nota pedindo emissão direto no Bling.
- **Modelo B (desenho pronto, não feito):** venda à ordem com três notas: o revendedor emite 5120/6120 para o comprador; o fornecedor emite 5119/6119 para o revendedor e a remessa 5923/6923 ao comprador, com o local de entrega. Para trocar: a opção "Como sai a nota" da Marca (`invoiceModel`) já aceita `on_behalf` e a tela a mostra como "em breve"; hoje o worker para a nota com esse modelo. Faltará: a nota do fornecedor para o revendedor (destinatário = `tenant_profile` do revendedor, preço = custo do item, já carregado em `ShipmentInvoiceLine.unitCostCents`), a remessa com o grupo de entrega e os CFOPs 5119/6119 e 5923/6923 nos padrões da Marca.
- **Descartado:** escrever o CFOP direto na nota com `PUT /nfe/{id}` (a API exige a nota inteira e qualquer campo esquecido iria errado para a SEFAZ) e criar a nota sem pedido de venda (`POST /nfe`; o cliente pediu o pedido no Bling para baixar estoque e financeiro).
- **Revisar se:** o contador mudar o CFOP (é só trocar na Marca e, se preciso, a natureza no Bling) ou a homologação mostrar que o Bling exige parcelas no pedido de venda.

## 2026-11-10: Repasse ao fornecedor pela divisão de pagamento do Mercado Pago

O revendedor paga o fornecedor pelo Checkout Pro do Mercado Pago com a divisão do marketplace. Cada fornecedor liga a conta Mercado Pago dele uma vez (OAuth pelo aplicativo de marketplace do SellBridge, tokens cifrados como os das lojas). A preferência é criada com o token do fornecedor, então o dinheiro cai na conta dele, e o SellBridge recebe a sua parte como `marketplace_fee`. O SellBridge não guarda saldo de ninguém. Decisões do Guilherme: "Esquece asaas por hora" (06/11) e "o 3 eu aprovo vai ser assim mesmo" (09/11).

- A taxa dessa divisão é a primeira configuração em tabela (`platform_settings`, uma linha), editável pelo admin ("Tem como fazer editavel no painel de admin?", 10/11). Enquanto não for definida, vale 0. Desde 2026-11-17 é a única taxa do SellBridge (ver "2026-10-08: Taxa da plataforma").
- Um pagamento é registrado só depois de lido de volta no Mercado Pago, com o token do fornecedor, e só se ele cita a parcela, foi pago para a conta ligada, em reais e com o mesmo valor. O aviso assinado e a volta do checkout usam o mesmo caminho, porque o aviso não chega a um servidor sem HTTPS.
- Uma parcela tem um pagamento só: um segundo clique reaproveita o checkout aberto (30 minutos, Pix incluído), e um pagamento em análise impede outro. Uma segunda aprovação fica registrada no log como pagamento duplicado, para ser devolvida à mão.
- Pix e cartão, cartão à vista. Ficam fora desta primeira versão: Asaas, Pagar.me, devolução e contestação depois do pagamento, e extrato dentro do SellBridge.
- Descartado: guardar o saldo no SellBridge e repassar depois (custódia de dinheiro de terceiros).

## 2026-11-12: Descrição sem emojis

Um revendedor contou (áudio de 12/11) que o Mercado Livre recusou as descrições dos produtos da StockShopp por causa dos emojis da planilha: o anúncio entrava sem descrição. A página oficial "Descrição de produtos" pede texto simples e o exemplo de recusa (`item.description.type.invalid`) aponta o emoji.

- **Não guardar emojis** ("Acho melhor so proibir os emotes no campo para nem no sellbridge guardar eles", Guilherme, 12/11). A regra é uma só (`packages/shared/src/domain/emoji.ts`): as descrições de produto e de anúncio recusam emojis no servidor; os campos de descrição (painel do fornecedor, equipe, produto próprio e publicação do revendedor) tiram os emojis assim que são digitados ou colados e dizem por quê.
- **Importações tiram sozinhas** (escolha do Guilherme, 12/11): planilha da equipe, planilha do painel e Bling guardam a descrição sem emojis e a prévia diz em quantos produtos tirou. Nenhum produto fica de fora por emoji.
- **Os já guardados** saem na migration 0069 (escolha do Guilherme, 12/11: "Limpar todos de uma vez"), em `supplier_products` e `listings`. A lista de caracteres do SQL é gerada do mesmo padrão do app e um teste compara os dois. Não dá para desfazer.
- **Ficam:** acentos, quebras de linha, pontuação, `#` (a página não fala de hashtags) e ©, ® e ™.
- **Descartado:** só limpar no envio ao Mercado Livre (a primeira versão), porque o texto com emoji continuava guardado e aparecia para fornecedor e revendedor.

## 2026-11-13: Vários fornecedores na mesma loja

O revendedor (StockShopp) quer publicar produtos de mais de um fornecedor na mesma loja. Guilherme, 13/11: "sim, um vendedor pode ter vários fornecedores". O plano foi aprovado em 13/11 ("Aprovo, pode começar") e entra em fatias. Esta decisão substitui a de "Um fornecedor por loja" (PR #96) e a parte "Uma loja, um fornecedor" de 2026-10-15.

- **Modelo:** a tabela `store_suppliers` (loja, fornecedor) guarda a lista de fornecedores de cada loja. A migração copiou o fornecedor de hoje de cada loja. Loja sem nenhuma linha continua "pendente". A coluna `store_connections.supplier_id` fica parada até todos os servidores rodarem o código novo e depois sai numa migração própria.
- **Regra:** publicar um produto numa loja exige que o fornecedor dele esteja na lista da loja; o estoque enviado ao marketplace segue a mesma regra.
- **O pedido já se dividia** por fornecedor do produto (um envio por fornecedor, com pagamento, taxa, repasse e NF-e por envio). Nada disso muda.
- **Etiqueta do Mercado Livre:** o ML dá uma etiqueta por pedido e por carrinho. Pedido ou carrinho com dois fornecedores se divide normalmente, mas a etiqueta do ML fica travada e o revendedor recebe o aviso do que fazer (decisão do Guilherme no mesmo ok de 13/11).
- **Fica de fora:** devolução que abre pedido para todos os fornecedores, avaliação que espera o pedido inteiro, taxa, repasse, NF-e, cadastro inicial (continua um fornecedor) e cobrança.

## 2026-11-15: A venda conta no mês em que foi paga

A auditoria da rodada 3 achou que o mês fechado, guardado logo depois que acaba, deixava de fora o pedido pago depois: ele não aparecia como venda em nenhum relatório mensal. Guilherme, 15/11: "Vamos fazer assim ok" e, no plano, "Sim, A agora".

- **Regra:** cada pedido ganha a data de pagamento (`orders.paid_at`), gravada na primeira vez que o SellBridge o vê pago. Pedido que já chega pago fica com a data do pedido, a não ser que o mês do pedido já tenha acabado: aí conta no mês em que foi visto, porque o mês fechado não muda. Os pedidos antigos pegaram a primeira data de pago do histórico (`order_status_changes`) ou, sem histórico, a data do pedido.
- **Onde vale:** relatórios mensais (revendedor, fornecedor e equipe), painel, Financeiro (lista, totais e planilha), vendas do fornecedor e a API pública. Todos filtram pela data de venda: a de pagamento ou, para pedido nunca pago, a do pedido (`saleDate`, com índice próprio). A lista do Financeiro mostra as duas datas quando são de dias diferentes.
- **Exemplo aprovado:** pedido de R$ 100 feito em 30/10 e pago em 02/11 aparece em outubro como "Valor aguardando pagamento: R$ 100" e em novembro como venda.
- **Cancelamento e reembolso:** por enquanto ficam no mês em que a venda foi paga (opção A). Contar no mês em que aconteceram (opção B, "Cancelados de meses anteriores") é a próxima tarefa.
- **Meses já guardados:** o relatório guardado passou para a versão 2. Um mês guardado na versão 1 (regra antiga) é recalculado uma vez na próxima leitura e trocado; depois disso fica guardado como sempre.
- **Fica pela data do pedido:** os indicadores de movimento (mais vendidos, temperatura do produto, clientes e recompra, horário das vendas no relatório).
- **Descartado:** cinco dias de carência antes de guardar o mês (só adia o problema) e a data de pagamento informada pelo marketplace (uma venda sincronizada atrasada cairia num mês já guardado).

## 2026-11-15: Convite da equipe sem empresa de revendedor (item 28.a)

- Atendente e supervisor convidados pela tela Equipe nascem sem organização: não têm loja, cadastro de revendedor nem plano, e entram direto na fila de chamados. O cadastro pelo site e o seed continuam criando a organização como antes.
- Admin convidado continua ganhando a organização, porque o admin também cuida de uma loja e entra pelo painel de vendas (`isTeamModeOn`, a mesma regra que manda atendente e supervisor para a fila).
- A regra mora em `createProfileForNewUser` (`apps/web/src/lib/server/sign-up-profile.ts`), que lê o cargo enviado por `/admin/create-user`. Essa rota é fechada ao navegador (item 10.b), só o convite a chama pelo servidor, e o cargo já passou pela conferência do plugin e pela trava do dono (item 10.a).
- As telas da equipe usam `requireStaffSession`, que não depende de organização. As telas de revendedor continuam exigindo uma (`requireTenantSession`) e recusam quem não tem.
- Atendente ou supervisor sem empresa vê só as telas da equipe e o próprio perfil (`isTeamOnlyAccount`): o menu esconde visão geral, pedidos, lojas, plano, suporte, avisos e a troca de modo; o perfil esconde as notificações, que são da loja; e "Seus dados" baixa só os dados pessoais (`requireAccountSession`).
- Quem já recebeu uma empresa por convite antes disso fica como está; limpar esses casos é tarefa à parte. Quem já era cliente e é promovido à equipe mantém a própria empresa.

## 2026-11-16: Lucro real por canal (etapa 1, a conta certa)

O cliente testou em 15/11: o catálogo mostrava "margem 24%" num produto que deixa R$ 1,30 (3,8%). A prévia descontava só os 14% de comissão e contava o frete como R$ 0 (a decisão D5 nunca foi tomada). Guilherme, 16/11, sobre o plano em três etapas: "Pode seguir".

- **A conta por canal** (`shared/domain/channel-fees.ts`): cada loja cobra do seu jeito, pelo marketplace dela.
  - **Mercado Livre:** a comissão do Clássico (a estimada, 14%, até a leitura ao vivo da etapa 2) mais o frete que o vendedor paga em toda venda. O valor vem da tabela oficial por preço e peso (`mercado-livre-shipping.ts`, MercadoLíder, verde e sem reputação), e abaixo de R$ 19 o frete é no máximo metade do preço.
  - **TikTok Shop:** abaixo de R$ 50, 10% + R$ 4,00; a partir de R$ 50, 6% + R$ 6,00. Soma-se o Programa de Frete, 6% do preço com teto de R$ 50.
  - **Shopee:** 20% + R$ 4,50 até R$ 79,99 e as outras faixas da tabela oficial. Fica só para estimativa, porque ainda não há conector.
  - As fontes e as datas de leitura estão no código.
- **Peso:** a conta usa o peso líquido da NF-e do produto. Sem peso, usa até 0,5 kg.
- **Piso do preço** (prejuízo bloqueia, como antes): passa a valer em cada canal das lojas escolhidas.
  - **Onde:** ao criar, ao publicar em lote e ao editar o preço.
  - **Mensagem:** nomeia o canal ("Com as taxas do Mercado Livre, o preço mínimo...").
  - **Telas:** com várias lojas, mostram o canal que deixa menos lucro.
- **`ESTIMATED_SHIPPING_CENTS` saiu:** o frete agora vem da tabela.
- **Mudou na execução:**
  - **Tabela do ML:** o plano dizia que o frete de reserva seria "o mais caro (de quem ainda não tem reputação)". A tabela oficial põe quem não tem reputação junto com o verde, e é essa a tabela usada. Amarela, laranja e vermelha pagam mais e entram com a leitura ao vivo por loja (etapa 2).
  - **Limites na tela da equipe:** os limites de aviso e de bloqueio editáveis pela equipe foram da etapa 1 para a etapa 3, para esta não depender da fila de migrações. Por enquanto o bloqueio segue `MIN_MARGIN_PERCENT` (0) e o aviso, os 15% de antes.
- **Etapas seguintes:**
  - **Etapa 2:** comissão e frete ao vivo da API do ML (`/sites/MLB/listing_prices`, `/users/{id}/shipping_options/free`), com cache e reserva, e o frete real nos pedidos (`/shipments/{id}/costs`).
  - **Etapa 3:** preço por canal, sugerido para 20%, avisos, anúncios no ar com prejuízo e a lista para a equipe.

## 2026-11-15: Repasse Mercado Pago sem pagamento em dobro e com devolução automática

A auditoria da rodada 3 (achado M9) mostrou um caminho para o revendedor pagar duas vezes o mesmo envio: um cartão em análise cujo aviso se perdeu, um segundo checkout aberto depois de 30 minutos e a aprovação tardia do primeiro recusada. O Guilherme aprovou os cinco pontos em 15/11 ("Pode abrir os dois") e as três escolhas do plano ("Sim, aprova os dois"). Esta decisão completa a de 2026-11-10.

- **Cada checkout fica guardado** (`shipment_payment_checkouts`, com o valor e a taxa que cobrou). Um pagamento é reconhecido pela referência do envio vindo de qualquer checkout que o SellBridge abriu para ele, com o valor e a taxa daquele checkout. Continuam as regras de 10/11: conta ligada, reais, lido de volta com o token do fornecedor.
- **Antes de um checkout novo**, o SellBridge lê no Mercado Pago os pagamentos dos anteriores: em análise trava ("Pagamento em análise"), aprovado marca o envio pago, recusado libera. Sem resposta do Mercado Pago, não abre checkout novo.
- **Conferência a cada 5 minutos** no worker (`supplier-payments`): todo pagamento em análise e os não pagos com checkout fechado há menos de 3 dias, 100 por rodada, o conferido há mais tempo primeiro.
- **Devolução automática** pelo Mercado Pago, com o token do fornecedor e uma chave de idempotência por envio (pedir de novo nunca devolve duas vezes):
  - o envio ainda com o fornecedor 24 horas depois do prazo de postagem (o do Mercado Livre; sem ele, o prazo de despacho do fornecedor, contado do encaminhamento), e nunca antes de 48 horas depois do pagamento;
  - o envio cancelado ou que voltou para o fornecedor, na hora (com a exceção de 2026-11-16, abaixo);
  - o envio "não entregue" (extravio) não é devolvido: o fornecedor postou, e a equipe olha o caso.
- **Devolução recusada** (falta de saldo na conta do fornecedor, conta desligada ou qualquer recusa que não seja instabilidade do Mercado Pago): o fornecedor é desativado pela chave que já existe (os anúncios pausam) e o caso vai para a tela Problemas, uma vez só. A documentação do Mercado Pago não traz o código da recusa por falta de saldo, por isso a regra vale para toda recusa definitiva.
- **Pagamento em dobro que ainda passar** aparece em Problemas, uma linha por envio, com o valor; a devolução dele continua manual.
- O worker passa a precisar das mesmas variáveis `MERCADO_PAGO_*` do site. O código do Mercado Pago fica em `packages/payments`, usado pelos dois.

## 2026-11-16: Cancelamento pelo revendedor depois do aceite não devolve sozinho

Na revisão de segurança da devolução automática apareceu um caso em que o fornecedor perderia o produto e o dinheiro: o revendedor cancela no SellBridge um envio que o fornecedor já aceitou (aceito, separando ou pronto), e o fornecedor pode ter postado antes de o rastreio mudar. Decisão do Guilherme em 16/11/2026, no chat com a Central: "Só avisar a equipe".

- **Cancelado pelo revendedor depois que o fornecedor aceitou:** o dinheiro fica com o fornecedor e a equipe é avisada na tela Problemas, uma vez só, com o pedido, o valor e o que conferir (se o fornecedor já postou; se não postou, a equipe devolve à mão no Mercado Pago). O pagamento guarda a hora do aviso (`shipment_payments.refund_held_at`), e a devolução automática deixa de olhar para ele.
- **Continua devolvendo na hora:** cancelamento pelo revendedor antes de o fornecedor aceitar, cancelamento pelo próprio fornecedor, cancelamento pelo marketplace e envio que voltou.
- **Como se sabe quem cancelou:** pelo histórico do envio (`shipment_events`): o último cancelamento, quem fez, e a etapa registrada logo antes dele.
- **Descartado:** devolver sempre na hora (o fornecedor que já postou fica sem produto e sem dinheiro) e esperar o rastreio por um prazo fixo antes de devolver (o envio cancelado no SellBridge não volta a ser rastreado).

## 2026-11-15: Repasse com proteção pelo Asaas (Conta Escrow)

O pedido original do cliente era "liberação só com o pedido entregue, para evitar golpe" (lacunas, bloco C). O SellBridge nunca guarda dinheiro de terceiros: quem guarda é o Asaas, na Conta Escrow da subconta do fornecedor, e o SellBridge só pede a liberação ou a devolução. Decisões do Guilherme em 15/11/2026: "Vamo de asaas então", "usa os 2 ne asaas e mercado pago", "Segura o dinheiro por 7 dias", "As taxas quem paga é o fornecedor", "Coloca como configuravel de agora mas deixa desativado por padrão"; plano aprovado com "Sim, aprova os dois".

- **Os dois convivem.** O Mercado Pago continua igual. O fornecedor escolhe em Recebimentos para onde vão os próximos pagamentos (`supplier_payment_choices`); sem escolha, vale a única conta que recebe, e o Mercado Pago quando as duas recebem. Pagamento já aberto ou pago termina onde começou; antes de trocar de gateway, as tentativas anteriores são lidas de volta (paga trava, aberta no Asaas é removida).
- **Conta do fornecedor:** o SellBridge abre a subconta com a chave dele (`POST /v3/accounts`), com o aviso automático já apontado para `/api/webhooks/asaas`, e liga a proteção (`POST /v3/accounts/{id}/escrow`, 30 dias, `isFeePayer: true`). A chave da subconta fica cifrada como os tokens das lojas. Sem a proteção ligada, a conta não recebe. Os documentos vão pelo link do Asaas (`onboardingUrl`) e a conta só recebe depois de aprovada (`general: APPROVED`).
- **Cobrança:** criada com a chave do fornecedor (ele é o emissor, então a tarifa do Asaas sai da parte dele), `externalReference` = o pagamento do envio no SellBridge, e a taxa do SellBridge no split (`fixedValue` para a carteira `ASAAS_WALLET_ID`), a mesma taxa editável do admin. O revendedor escolhe Pix, cartão à vista ou boleto na página do Asaas (desde 18/11/2026, só Pix ou cartão, escolhidos no SellBridge; ver abaixo).
- **Pagamento em dobro:** uma cobrança por envio; o Asaas não tem chave de idempotência, então antes de abrir uma cobrança o SellBridge lista as do envio pela referência (paga é registrada e trava; aberta é reaproveitada; vencida é removida antes da nova). Uma cobrança só conta se foi aberta para aquele envio, com aquele valor e aquela taxa. A conferência a cada 5 minutos lê de volta as cobranças, e uma segunda paga vai para Problemas (`asaas.duplicate_payment`).
- **Liberação:** 7 dias depois da primeira entrega confirmada (marketplace ou revendedor; o fornecedor não consegue marcar a própria entrega), pelo worker, com `POST /v3/escrow/{id}/finish`. O pedido é reservado no banco antes da chamada e nunca repetido; sem confirmação, só é pedido de novo depois de 1 hora e se o Asaas ainda mostrar o dinheiro guardado.
- **Devolução:** envio cancelado, não entregue ou devolvido antes da liberação devolve o valor inteiro do dinheiro guardado (`POST /v3/payments/{id}/refund`; a taxa do split volta junto). Devolução aberta pelo revendedor pausa e vai para Problemas; contestação no cartão pausa e fica com o Asaas. Faltando 5 dias para o prazo de 30 do Asaas sem entrega confirmada, o caso vai para Problemas. Em Problemas, o admin escolhe "Devolver ao revendedor" ou "Liberar ao fornecedor"; o worker executa.
- **Cancelado pelo revendedor depois do aceite** (mesma decisão de 16/11/2026, "Só avisar a equipe"): o dinheiro guardado não volta sozinho; o caso pausa e vai para Problemas com os botões "Devolver ao revendedor" e "Liberar ao fornecedor".
- **Fornecedor novo** (configuração do admin, desligada por padrão, N = 5): com a regra ligada, quem tem menos de N entregas confirmadas só recebe pelo Asaas.
- **Variáveis** (site e worker): `ASAAS_API_URL`, `ASAAS_API_KEY`, `ASAAS_WALLET_ID`, `ASAAS_WEBHOOK_TOKEN`. Sem as três últimas, o Asaas fica desligado. Em produção, só `https://api.asaas.com/v3`. O e-mail que o Asaas avisa quando os avisos falham é o primeiro de `ADMIN_EMAILS`.
- **A conferir no sandbox:** se a subconta pode mandar a taxa para a carteira do SellBridge no split (senão, a cobrança passa a ser criada pela conta do SellBridge com o split para o fornecedor); devolução com o dinheiro guardado; quando a guarda começa no cartão (o Asaas só considera o cartão "recebido" uns 30 dias depois); o formato da lista de documentos; e se a chave da subconta vem na criação (depois do período de avaliação, depende do modelo BaaS pedido ao gerente do Asaas).
- **Descartado:** o SellBridge guardar o dinheiro e repassar depois (custódia de terceiros); a cobrança emitida pela conta do SellBridge (o SellBridge viraria o recebedor e pagaria a tarifa do Asaas).

## 2026-11-18: Pagamento ao fornecedor só pelo Asaas (Mercado Pago escondido)

Guilherme, 18/11/2026: "vai ser somente asaas para pagar temos que arrumar isso" e, sobre apagar ou esconder o código do Mercado Pago, "Só esconde". Plano aprovado com "Aprovo, pode começar" e "Aprovo todas". Esta decisão substitui o "Os dois convivem" de 2026-11-15 e a escolha entre as duas contas em Recebimentos.

- **Uma chave só:** `MERCADO_PAGO_SUPPLIER_PAYMENTS_ON = false` (`packages/payments/src/mercado-pago/settings.ts`). Com ela desligada, `mercadoPagoSettingsFrom` devolve null mesmo com as variáveis `MERCADO_PAGO_*`. O site e o robô nunca abrem, conferem nem devolvem um pagamento pelo Mercado Pago. A ligação de conta volta para Recebimentos sem ligar nada, e o aviso do Mercado Pago responde 404.
- **Telas:**
  - Recebimentos mostra só a conta Asaas.
  - O pedido do revendedor paga só pelo Asaas.
  - A regra de fornecedor novo sai das configurações do admin. O valor salvo fica guardado, mas não muda mais nada, porque todo pagamento já é protegido.
- **O código fica:**
  - Os cartões do Mercado Pago vão para `mercado-pago-account-card.tsx`, fora das telas.
  - Os testes do código escondido rodam com a chave ligada só dentro do teste.
  - Nada sai do banco (o valor `mercado_pago` continua). Não havia pagamento nem conta ligada em produção.
- **Para religar:** virar a chave e voltar com as telas, que ficaram fora da página, e com a regra do admin.

### O que o sandbox do Asaas confirmou (18/11/2026)

Teste de ponta a ponta com a conta de sandbox do SellBridge, por um script local (`serve-asaas-sandbox.sh`, fora do repositório) e um endereço público temporário pelo Tailscale Funnel ("Pode usar", Guilherme, 18/11/2026; desligado no fim). Os itens 2 a 6 são os pontos que 2026-11-15 deixou "a conferir"; os outros são achados novos.

1. **Aviso:** o Asaas recusa abrir a subconta com um endereço de aviso que não é público ("A url informada é inválida" para localhost). Pelo endereço público, o aviso de pagamento chegou e marcou o envio pago em segundos.
2. **Split da subconta para a carteira do SellBridge:** funciona, depois de a conta principal ligar "Habilitar Split" (Integrações > Segurança, confirmado por código do SMS ou do aplicativo). Sem isso, toda cobrança é recusada ("A criação de Split de pagamento está desabilitada"). **A conta de produção precisa ligar o mesmo antes do primeiro pagamento.**
   - Uma cobrança de R$ 80,00 com 1% mandou R$ 0,80 para a carteira do SellBridge.
   - A parte do SellBridge fica `DONE` quando o pagamento é recebido e `AWAITING_CREDIT` no cartão, até ele compensar.
3. **Devolução com o dinheiro guardado:**
   - **Cartão:** funciona com a chave da subconta. A cobrança vira `REFUNDED` e a parte do SellBridge é cancelada junto.
   - **Boleto:** o Asaas não devolve ("Somente é possível estornar cobranças cuja a forma de pagamento seja cartão de crédito ou Pix"). O caso vai para Problemas, como previsto.
   - **Pix:** não deu para simular, porque pagar um QR Code exige permissão de saque na chave.
   - O boleto saiu das formas de pagamento no mesmo dia (abaixo).
4. **Quando a guarda começa no cartão:** na confirmação do cartão, não 30 dias depois. A guarda vence 30 dias depois da confirmação.
5. **Lista de documentos:** não apareceu. O sandbox aprova a subconta na hora, sem pedir documentos.
6. **Chave da subconta:** vem na criação no sandbox. Depois do período de avaliação em produção, segue dependendo do modelo BaaS pedido ao Asaas.
7. **Achados corrigidos:**
   - **Site da subconta:** a cobrança exige que o endereço de volta (`successUrl`) seja do site cadastrado na subconta. A subconta agora abre com o endereço do SellBridge como site.
   - **Liberação:** só a chave da conta principal encerra a guarda (`POST /v3/escrow/{id}/finish`); a da subconta recebe 404. A liberação agora usa a chave do SellBridge, e o worker liberou 7 dias depois da entrega.
   - **Motivo da recusa:** o registro de cobrança recusada passou a guardar o motivo que o Asaas devolve.

### Só Pix e cartão à vista, sem boleto (18/11/2026)

Guilherme, 18/11/2026: "Então tira o boleto e deixa so oq ele pediu". O cliente pediu "Pix e cartão" (áudio 1) e "Pix com QR Code e copia e cola" mais "cartão de crédito" (relatório de 12/11), e o Asaas não devolve boleto.

- **Como o Asaas restringe:**
  - Com `billingType: UNDEFINED`, o pagador escolhe entre as formas ligadas na conta, e a página do Asaas oferece o boleto (conferido no sandbox).
  - Com `PIX`, a página mostra só o Pix.
  - Com `CREDIT_CARD`, mostra só o cartão. O Asaas acrescenta sozinho o cartão de débito, que também é pago à vista, e não pede parcelas quando a cobrança vai sem `installmentCount`.
  - Fontes: "Criar nova cobrança" na documentação do Asaas e o sandbox, ambos em 18/11/2026.
- **O que mudou:**
  - O pedido do revendedor tem dois botões, "Pagar com Pix" (o principal) e "Pagar com cartão".
  - A cobrança é aberta só com a forma escolhida (`SUPPLIER_PAY_METHODS` em `@sellbridge/shared/shipment-payments`).
  - Se o revendedor voltar e escolher a outra forma, a cobrança aberta é apagada no Asaas e outra é aberta. Nunca ficam duas pagáveis.
- **Descartado:** o Checkout do Asaas (`POST /v3/checkouts`), que aceita `billingTypes: [PIX, CREDIT_CARD]` numa página só. Ele cria a cobrança só depois do pagamento e pede itens com imagem, o que obrigaria a refazer a guarda, o split e o aviso, já conferidos no sandbox.

## 2026-11-16: Lucro real por canal (etapa 2a, comissão e frete lidos da loja)

Guilherme aprovou as três etapas do lucro real; a Central mandou começar a etapa 2 no mesmo dia. A etapa 2 foi dividida: esta parte (2a) lê as taxas da loja. O frete real de cada pedido (2b) vem num PR seguinte, que mexe nos arquivos de pedido.

- **De onde vem:**
  - **Comissão:** a do Clássico na categoria do produto no Mercado Livre, lida com a conta da loja em `/sites/MLB/listing_prices`. A pergunta vai com o preço de R$ 100,00: acima do limite do frete grátis não entra taxa fixa, e a porcentagem da categoria quase não muda com o preço.
  - **Frete:** o que a loja paga pelo pacote, lido em `/users/{id}/shipping_options/free`, uma vez por faixa de preço da tabela (8 perguntas). A resposta já traz o desconto da reputação da loja.
  - **Medidas:** o frete só é lido quando o fornecedor informou as quatro medidas da embalagem nos campos do Mercado Livre. Sem elas, o frete continua o da tabela oficial pelo peso, e a tela diz o motivo.
  - **Fontes:** as páginas oficiais estão citadas no código, lidas em 16/11/2026.
- **Memória:** as respostas ficam guardadas por loja na tabela `marketplace_fee_quotes`.
  - Até 24 horas, a resposta guardada é usada sem perguntar de novo.
  - Depois disso, o sistema pergunta de novo. Se o Mercado Livre não responder, usa a última resposta de até 7 dias e, passado isso, volta à estimativa.
  - Ficou no banco, e não na memória do servidor, para os 7 dias valerem mesmo com o servidor reiniciado a cada atualização.
- **Várias lojas:** vale a mais cara. Para a comissão e para cada faixa de frete, usa-se o maior valor entre as lojas, para nenhuma loja lucrar menos do que a tela mostra.
- **Onde vale:**
  - **Telas:** a nova publicação (lucro, atalhos de preço e aviso) e o diálogo de editar preço, com uma frase dizendo de onde veio o número ("Comissão e frete da sua loja no Mercado Livre, consultados há 3 horas").
  - **Servidor:** o piso do servidor ao criar o anúncio e ao trocar o preço.
- **Fora, de propósito:** o catálogo e a publicação em lote continuam na estimativa da etapa 1. Ler 9 valores por produto e por loja numa grade de 24 produtos seria pergunta demais ao Mercado Livre por página aberta.
- **Testes:** nenhuma chamada real ao Mercado Livre. Os testes de unidade usam respostas no formato da documentação, e o teste de navegador usa o substituto do Mercado Livre (`e2e/mercado-livre.fixture.ts`).

## 2026-11-17: Lucro real por canal (etapa 2b, o frete real de cada venda no Financeiro)

A segunda parte da etapa 2: o Financeiro passa a descontar o frete que o Mercado Livre cobrou do vendedor em cada venda, e não só a comissão.

- **De onde vem:** `GET /shipments/{id}/costs` (cabeçalho `x-format-new: true`), página oficial "Gerenciamento de envios", lida em 17/11/2026. O valor é o `senders[].cost` da loja, o custo final do envio que o vendedor paga, já com desconto. Um envio pode ter itens de vários vendedores, então vale só a linha da loja.
- **Quando:** a cada aviso de pedido do Mercado Livre (o mesmo caminho que traz o pedido). Se o envio ainda não existe, ou a leitura falha, o pedido entra mesmo assim: o frete fica sem valor e o próximo aviso tenta de novo. Um aviso sem o frete nunca apaga o que já foi lido.
- **Onde guarda:** a coluna `orders.seller_shipping_cents`, nula enquanto o Mercado Livre não informou.
- **Na conta:** o frete entra junto com a tarifa do marketplace, como as prévias de preço já fazem (`fee-model.ts`). Vale para o relatório, a página do pedido e a API pública (o campo `marketplaceFeeCents` passa a incluir o frete, e a descrição dele diz isso). Pedido cancelado ou devolvido continua sem tarifa.
- **Carrinho:** o Mercado Livre manda um carrinho (vários pedidos, um `pack_id`) num envio só, e cada pedido do carrinho informa o custo do envio inteiro. O frete conta uma vez, no primeiro pedido do carrinho que conta como venda (`sellerShippingOnce`); os outros ficam com zero. Achado da revisão de segurança de 17/11/2026.
- **Fora:** os pedidos antigos não são relidos. O frete aparece nos pedidos que receberem um aviso novo do Mercado Livre depois da atualização.

## 2026-11-17: Avisos do Mercado Livre de envio e de reclamações

- **Envio na hora:** o tópico `shipments` passa a disparar a mesma leitura da tarefa de 30 minutos para os pedidos do envio. Descartado: ler o envio direto pelo id do aviso, que duplicaria a regra de status de `getMercadoLivreShipping`. A tarefa periódica fica como rede de segurança: relê a cada 6 horas os pacotes de lojas que recebem avisos (marcado em `store_connections.last_shipment_notice_at`), sem configuração; loja sem avisos segue nos 30 minutos.
- **Reclamações só mostradas:** `post_purchase` (filtros `claims` e `claims_actions`) grava a reclamação em `marketplace_claims` e avisa revendedor e fornecedor; responder, reembolsar e revisar devolução ficam no Mercado Livre (fora do escopo pedido). Tabela própria, separada de `return_claims` (crédito do fornecedor ao revendedor).
- **Ordem e repetição:** o aviso é só um gatilho; o recurso é sempre relido com o token da loja. A reclamação guarda o `last_updated` do Mercado Livre e uma leitura mais antiga não sobrescreve; os avisos ao cliente usam chave por reclamação e momento, então um aviso repetido não chega duas vezes.
- **Correção:** os avisos com subtópico trazem `id` em vez de `_id` e eram recusados com 401; o Mercado Livre repetiria por 1 hora e poderia desligar o tópico.
- **Busca diária:** abertas de qualquer idade mais as atualizadas em 26 horas, por loja, até 200 por rodada. Cobre aviso perdido e as reclamações de pedidos vendidos antes de os tópicos serem ligados.

## 2026-11-18: Endereço de compra do revendedor nunca no fornecedor (parte 1: conferência e trava)

Pedido da StockShopp em 17/11/2026: revendedores põem o endereço do fornecedor na conta do Mercado Livre (para envio e devolução), fazem compras pessoais com a mesma conta e as encomendas chegam no fornecedor. Guilherme aprovou o plano e as quatro recomendações em 18/11/2026 ("Aprovo todas").

- **Quando confere:** ao conectar a loja (no máximo 5 segundos de espera; a loja conecta de qualquer jeito), no botão "Já arrumei, conferir de novo" em Lojas e uma vez por dia no worker (a tarefa roda de hora em hora e pega até 200 lojas conferidas há mais de 24 horas).
- **Regra:** compara o endereço de compra da conta com o endereço da nota fiscal de cada fornecedor da loja, por CEP, número e rua (sem acento e sem "Rua", "Av." e afins). O complemento fica de fora: "sala 2" e "casa" no mesmo número são a mesma porta para o entregador. "s/n" só bate com "s/n".
  - **Igual ao de um fornecedor:** a loja continua vendendo, mas não publica produto novo até o revendedor arrumar. Aviso no sino e por e-mail uma vez, quando muda de certo para errado; item vermelho em "Precisa de você"; cartão vermelho em Lojas.
  - **Igual ao endereço de envio da conta, sem bater com fornecedor:** só aviso em Lojas (decisão 2 do Guilherme). Cobre o fornecedor que não tem endereço de nota fiscal cadastrado.
  - **Conta sem endereço de compra marcado:** aviso em Lojas, sem trava.
  - **Mercado Livre fora do ar:** mantém o último veredito (uma queda nunca trava nem libera); loja nunca conferida fica "não conferido", sem trava.
- **Descartado:** travar a conexão até corrigir (os endereços só podem ser lidos depois da autorização, e travar as vendas de uma loja que já vende seria pior).
- **Privacidade:** nenhum endereço é guardado nem vai para o log; a tabela `store_buyer_address_checks` tem só o veredito, o fornecedor, quando conferiu e desde quando está errado.
- **Ainda não:** alarme falso (revendedor no mesmo prédio do fornecedor) é liberado pela equipe na parte 3; até lá, o cartão manda falar com o suporte. Passo a passo com prints do Mercado Livre (parte 2) e regras de ouro do revendedor com advertência (parte 3) vêm em PRs seguintes. Shopee fica fora (sem conector).
- **Testes:** nenhuma chamada real ao Mercado Livre. Respostas no formato da documentação nos testes de unidade, o substituto do Mercado Livre (`e2e/mercado-livre.fixture.ts`) no teste de navegador, e o worker dos testes de navegador recebe "não encontrado" em vez de chamar o Mercado Livre.

## 2026-11-18: Regras de negócio decididas pelo dono do produto

- **Decisão (Guilherme, "4 sim", chat da Central):** as decisões de negócio deixam de esperar o cliente. Quem decide é o dono do produto, com a Central; o que o cliente pede entra como informação, não como trava.
- **O que muda:** o princípio 2 e a seção 8 de `docs/prompts/execucao-tela-a-tela.md` (a tabela D1–D11 passa a mostrar a situação de cada decisão), a nota de `docs/prompts/coordenacao.md` e o aviso no topo de `docs/prompts/fase-cliente-1.md`. As entradas antigas marcadas `PENDENTE CLIENTE` continuam como histórico.
- **Descartado:** continuar com flags desligadas e adapters de faz de conta para cada decisão em aberto, que travava itens já decididos na prática.

## 2026-11-18: Taxa do canal na venda manual

A venda manual (Shopee e TikTok Shop) era gravada com a taxa do marketplace em zero, então o lucro do Financeiro e dos relatórios não descontava o que o canal fica. Guilherme escolheu a opção A em 18/11/2026 ("Aprovo todas") e aprovou o plano no mesmo dia ("Pode seguir").

- **Na tela:** um campo "Taxa da Shopee (R$)" ou "Taxa do TikTok Shop (R$)", que aparece com o primeiro produto e já vem preenchido com o cálculo pela tabela do canal, com uma frase dizendo isso e pedindo para conferir no pedido. Enquanto o lojista não mexe, o valor acompanha canal, quantidades e preços; se ele digita, vale o valor dele, e um botão volta ao cálculo.
- **O cálculo:** cada produto pela tabela do canal (`channel-fees.ts`, a mesma das prévias de preço), vezes a quantidade, somado. Shopee: comissão e valor fixo por unidade. TikTok Shop: comissão, valor fixo e o Programa de Frete por unidade.
- **Regras:** a taxa vai de R$ 0,00 até o total da venda, e o aviso aparece ao lado do campo. Zero é aceito (o lojista digita 0).
- **Onde grava:** `orders.marketplace_fee_cents`, a mesma coluna das vendas sincronizadas. O Financeiro, os relatórios, a página do pedido e a API pública já leem esse campo. Sem migração.
- **Vendas manuais antigas:** ficam com a taxa zero. O valor real não é conhecido, e recalcular mudaria o lucro de meses fechados com um número que o lojista nunca viu.

## 2026-11-18: Aprovação automática do fornecedor que se cadastra sozinho

Decisão do Guilherme em 18/11/2026: "Vamos de C." (o fornecedor novo passa por aprovação automática, e a equipe cuida só do que falhar); ele confirmou que o admin continua podendo desativar. Plano aprovado no mesmo dia ("Pode começar").

- **Quem passa:** só o fornecedor que cria a marca pelo painel (`createSupplierBrand`) nasce "em análise" (`suppliers.approval_status = 'pending'`, migration nova). Os fornecedores que já existiam e os cadastrados pela equipe ficam aprovados (padrão da coluna). Desativar, reativar e advertir continuam iguais: `active` e `approval_status` são independentes.
- **Em análise:** o fornecedor monta a marca e os produtos, mas nenhum revendedor o vê. Toda leitura do revendedor passa por `supplierOpenToResellers()` (`repositories/sql/sellable.ts`: ativo e aprovado), usada no catálogo, na página e na lista de fornecedores, na publicação, na sincronização e na API pública. Recusado: o painel continua, mas não cadastra produtos novos.
- **Conferência:** CNPJ ativo e razão social igual à da Receita (ignorando acentos, maiúsculas, pontuação, o tipo da empresa e o CPF que o MEI carrega no nome), e, com a chave "Exigir conta de recebimento para aprovar" ligada, a conta do Asaas aprovada. A regra pura está em `shared/domain/supplier-approval.ts`. Roda ao salvar a marca e numa rodada do worker a cada 15 minutos (até 20 fornecedores, um de cada vez).
- **Consulta pública:** BrasilAPI (`/api/cnpj/v1/{cnpj}`), gratuita e sem chave, mantida por voluntários, sem garantia de funcionamento, com os dados abertos da Receita (atualizados uma vez por mês, então até ~30 dias de atraso). Fora do ar, lenta (6 s) ou com resposta estranha conta como "fora do ar": o fornecedor fica "consultando" e, depois de 1 hora sem resposta, vai para a fila da equipe. `CNPJ_LOOKUP_URL` só muda para o substituto dos testes (`e2e/cnpj.fixture.ts`); nenhum teste chama a consulta real. Desde 02/12/2026 a consulta se identifica pelo nome e tem a Minha Receita como reserva (`decisions/2026-12-02-consulta-do-cnpj.md`).
- **Fila da equipe:** `/admin/fornecedores/aprovacao` ("Fornecedores em análise"), aberta pelo aviso na lista de fornecedores e pelo cartão da ficha. Mostra o motivo, o CNPJ, a razão social informada e a da Receita, com Aprovar e Recusar (motivo obrigatório, que o fornecedor lê no painel). Só administradores decidem; a decisão vai para a auditoria.
- **Conta de recebimento:** a chave fica desligada até o Asaas funcionar em produção (sem ela, nenhum fornecedor novo passaria).
- **Descartado:** a consulta oficial do Serpro (tempo real, mas paga e com contrato; fica para quando o volume justificar), ReceitaWS e CNPJá aberto (3 a 5 consultas por minuto) e o site da Receita (captcha). Também descartado reaproveitar `active = false` para "em análise": misturaria a análise com a desativação da equipe e bloquearia o cadastro dos produtos.
