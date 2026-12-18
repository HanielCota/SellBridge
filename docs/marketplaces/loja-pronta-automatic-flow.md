# Loja Pronta automatic flow (contract)

Status: draft for approval, 10/12/2026. Decided by Guilherme on 09-10/12/2026. This is the
contract between Loja Pronta Prime (`HanielCota/loja-pronta-prime`) and SellBridge. Three
build chats implement it in parallel from this file alone. When the code disagrees with this
file, stop and ask the Central; do not improvise a new shape.

Words used here:

- **Student**: the Loja Pronta buyer who becomes a SellBridge seller.
- **subject**: the Loja Pronta user id. It is the student's key in every call and event, as in
  the existing benefits bridge (`packages/database/src/repositories/loja-pronta.ts`).
- **Partner key**: the SellBridge developer key that the Loja Pronta server holds. All calls
  below go to `https://<sellbridge>/api/dev/v1` with `Authorization: Bearer <partner key>`.
  Errors use `application/problem+json`, as today, with a stable `code` field.

## 1. The journey

| #   | What happens                                                                                                                                                                                                                                                                                                                          | Who does it                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1   | Student buys on Hotmart. Loja Pronta creates her member account (exists today).                                                                                                                                                                                                                                                       | Loja Pronta                           |
| 2   | Loja Pronta calls `POST /accounts`. SellBridge creates or links her seller account, with the Essencial plan as the Loja Pronta benefit. She sees nothing. SellBridge answers with the outcome and also sends `account.*`.                                                                                                             | Loja Pronta → SellBridge              |
| 3   | First access to Loja Pronta: she changes the temporary password (exists), accepts the Loja Pronta and SellBridge terms on one screen, ticks once "podem montar e publicar minha loja", and picks a niche. Loja Pronta calls `POST /accounts/{subject}/consents`.                                                                      | Loja Pronta → SellBridge              |
| 4   | "Sua loja na Shopee": a guide to open the Shopee shop and a "Ligar minha loja" button. Loja Pronta calls `POST /shopee-connections`, gets a Shopee authorization address and sends her there. Shopee returns to SellBridge's callback, which saves the shop and redirects at once back to Loja Pronta. No SellBridge screen is shown. | Loja Pronta, SellBridge, Shopee       |
| 5   | SellBridge sends `store.connected`. Loja Pronta draws a random store template inside her niche and calls `POST /store-setups` with `mode: "automatic"`. SellBridge queues the publication with no approval page: AI fills Shopee attributes, the only connected shop is used, products without stock are skipped.                     | SellBridge → Loja Pronta → SellBridge |
| 6   | A floating progress card in Loja Pronta follows `setup.product_published` / `setup.product_failed`, then `setup.completed` or `setup.failed`, and shows a notice at the end.                                                                                                                                                          | SellBridge → Loja Pronta              |
| 7   | "Sua loja está no ar" with the Shopee shop link. From then on a "Minhas vendas" button opens SellBridge without a password through the existing bridge.                                                                                                                                                                               | Loja Pronta → SellBridge              |

If step 2 ends in `needs_support`, steps 3-7 are blocked in Loja Pronta with the message
"Estamos preparando sua conta. Nosso suporte vai falar com você." and SellBridge opens a support
ticket. If step 4 fails, the button stays and she can try again.

## 2. SellBridge API (new and changed)

New scopes in `packages/shared/src/developer-api/scopes.ts`, all opt-in (never in
`DEFAULT_DEVELOPER_SCOPES`): `accounts:link`, `stores:connect`, `store-setups:auto`,
`webhooks:manage`. The Loja Pronta partner key gets all four plus the existing
`suppliers:read`, `store-setups:create`, `store-setups:read`.

Every `POST` below accepts `Idempotency-Key` (1-128 chars) with the same rule as store setups
today: a byte-identical retry returns the original response, a changed body with the same key
returns `409 idempotency_conflict`. Keys live 7 days. The per-key rate limit is the existing one.

### 2.1 `POST /accounts` (scope `accounts:link`, owner A)

Create or link the student's seller account at purchase time.

Request:

```json
{
  "subject": "lp_user_id",
  "email": "aluna@example.com",
  "name": "Maria Silva",
  "cpf": "12345678909",
  "purchase": {
    "transaction": "HP123",
    "productUcode": "uuid",
    "purchasedAt": "2026-12-10T07:00:00Z"
  }
}
```

- `email` is trimmed and lowercased. `name` uses `freeText()`, 2-120 chars. `cpf` is optional,
  11 digits, checksum valid; send it whenever Hotmart gave `buyer.document`.
- The CPF is used only for matching and is never stored by SellBridge beyond what the account
  holder already has. It never goes to logs.

Matching, in this order (first rule that applies wins):

1. `subject` already linked (row in `loja_pronta_links`) → return the stored outcome again
   (`200`). Same call twice is always safe even without an idempotency key.
2. A user with this e-mail exists and is a SellBridge staff member or belongs to a supplier
   organization → `needs_support`. Nothing is linked. A support ticket is opened with reason
   `loja_pronta_email_in_other_area` (rule: one area per account,
   `apps/web/src/lib/server/auth-route-policy.ts`, decision
   `docs/decisions/2026-11-18-fornecedor-pelo-painel.md`).
3. A user with this e-mail owns a seller organization → create a pending link → `linked_by_email`.
   The owner signs in to SellBridge with her existing credentials and confirms the link.
4. `cpf` given and exactly one seller organization has an owner whose account holder CPF equals
   it (the holder CPF billing already reads, `BillingHolder.cpf` in
   `apps/web/src/features/billing/subscription-actions.server.ts`) → link it →
   `linked_by_cpf`, also pending owner confirmation. SellBridge e-mails the old account's owner: "Sua conta SellBridge foi ligada
   à sua compra da Loja Pronta. Se não foi você, fale com o suporte." More than one match →
   `needs_support` with reason `loja_pronta_cpf_ambiguous`.
5. Otherwise → create a user (e-mail verified, no password, customer role), a seller
   organization she owns, the `loja_pronta_links` row, and the benefit → `created`.

Linking or creating gives the Essencial plan through the existing Loja Pronta benefit
(`findLojaProntaBenefit`, eligibility still checked against Loja Pronta's
`/api/sellbridge/benefit`). No Asaas charge is created.

Response `201` (created) or `200` (all other outcomes):

```json
{ "data": { "outcome": "created", "organizationId": "uuid", "supportTicketId": null } }
```

`outcome` is `created | linked_by_email | linked_by_cpf | needs_support`. `organizationId` is
`null` for `needs_support`; `supportTicketId` is set only for it.

Errors: `400 invalid_body`, `409 subject_conflict` (this e-mail or CPF account is already linked
to a different subject), `409 idempotency_conflict`.

Events: each outcome also enqueues `account.created`, `account.linked` (with `via: "email" |
"cpf"`) or `account.needs_support`. Pending links return a null organization ID.
The ID becomes available in `account.confirmed` after the owner confirms the link.

### 2.2 `GET /accounts/{subject}` (scope `accounts:link`, owner A)

Response `200`: `{ "data": { "outcome", "organizationId", "termsVersion": string|null,
"publishAuthorizedAt": string|null, "shopeeStore": { "storeId", "shopId", "shopUrl" } | null } }`.
`404 subject_not_found`. Loja Pronta uses it to recover after a missed event.

### 2.3 `POST /accounts/{subject}/consents` (scope `accounts:link`, owner A)

Records the SellBridge terms acceptance and the one-time publish authorization she gave on the
Loja Pronta screen.

```json
{
  "termsVersion": "2026-11-01",
  "publishAuthorization": {
    "text": "Autorizo a Loja Pronta e o SellBridge a montar e publicar minha loja na Shopee.",
    "textVersion": "1",
    "acceptedAt": "2026-12-10T07:10:00Z",
    "ip": "203.0.113.5",
    "userAgent": "Mozilla/5.0 ..."
  }
}
```

- `termsVersion` must equal the current SellBridge terms version, else
  `422 terms_version_outdated` (with `currentVersion` in the problem body). Loja Pronta shows
  the SellBridge terms from `GET /terms/current` (same scope; returns `{ version, url }`).
- Writes a `terms_acceptances` row (unique per user and version, so repeats are no-ops) and a
  row in the new `partner_publish_authorizations` table (organization, subject, text, text
  version, accepted at, ip, user agent, partner key id). One active row per organization; a
  repeat with the same `textVersion` is a no-op.
- Response `200`: `{ "data": { "termsVersion", "publishAuthorizedAt" } }`.
- Errors: `404 subject_not_found`, `409 account_needs_support`.

### 2.4 `POST /shopee-connections` (scope `stores:connect`, owner B)

```json
{
  "subject": "lp_user_id",
  "returnUrl": "https://membros.escalashop.com.br/minha-loja/shopee/retorno"
}
```

- `returnUrl` origin must equal `LOJA_PRONTA_BRIDGE_ORIGIN` (the bridge allowlist that already
  exists). Anything else → `422 return_url_not_allowed`.
- Requires the SellBridge terms accepted (`412 terms_not_accepted`).
- If the organization already has a connected Shopee shop → `200` with
  `{ "data": { "status": "already_connected", "storeId", "shopUrl" } }` and no new URL.
- Otherwise `201`: `{ "data": { "connectionId": "uuid", "authorizationUrl": "https://partner.shopeemobile.com/...", "expiresAt" } }`.
  The URL lives 15 minutes. The OAuth state is bound to the organization and `connectionId`
  (no SellBridge session involved) and stored server side.
- The existing callback (`apps/web/src/routes/api/oauth/$marketplace/callback.ts`) recognizes
  a partner state, saves the shop for that organization with the existing token code
  (`packages/marketplaces/src/shopee/oauth.ts`), and redirects to
  `returnUrl?connection=<connectionId>&result=connected` or `&result=failed&reason=<code>`.
  It never renders a SellBridge page. Reasons: `denied`, `expired`, `shop_in_other_account`,
  `not_brazil`, `seller_registration` (the student has not finished her seller registration in
  the Shopee Seller Center), `shop_banned` (Shopee banned the shop), `error` (anything else).
- Emits `store.connected` or `store.connection_failed`.
- Errors: `404 subject_not_found`, `409 account_needs_support`.

### 2.5 `POST /store-setups` with `mode: "automatic"` (scope `store-setups:auto`, owner B)

Same endpoint and body as today (`docs/marketplaces/loja-pronta-store-setup.md`), plus:

- `mode`: `"approval"` (default, today's behavior) or `"automatic"`.
- In automatic mode `products` has 1 to 20 entries (Loja Pronta templates hold up to 20; each
  size or colour a supplier lists as its own product counts as one), `profile` is optional as
  today, and `shopeeAttributeAnswers` is optional: missing attributes are filled by the existing
  AI suggestion for the shop category, without a review screen. Shopee questions and AI
  suggestions run in batches of five products.
- `promotion` (optional, both modes): `{ "discountPercent": 5..50 }`. Once every product has
  left `pending`/`publishing`, the worker job `create-store-setup-discounts` reads each published
  item's current Shopee price, creates one shop discount (`v2.discount.add_discount`, named
  "Desconto da loja", starting 65 minutes later because Shopee refuses less than an hour, and
  lasting 179 days because it refuses 180) and adds the items with `add_discount_item` (50 per
  call, no purchase limit). The discount id is saved before the items, so a retry never creates
  a second discount. `GET /store-setups/{setupId}` reports it under `promotion`; it never holds
  back the setup status. Requires the Shopee app type to allow the Discount API (ERP System).
- Preconditions, checked in this order: publish authorization recorded
  (`412 publish_authorization_missing`), exactly one connected Shopee shop
  (`412 no_connected_shop`; two or more → `409 ambiguous_shop`, which cannot happen in this
  flow), no other automatic setup still running for the organization (`409 setup_in_progress`).
- Products whose supplier stock is zero are skipped (not an error), reported per product as
  `skipped` with code `no_stock`. If every product is skipped → `422 nothing_to_publish`.
- Response `201`: `{ "data": { "setupId", "status": "queued", "products": [{ "productId", "status": "queued" | "skipped", "code": null | "no_stock" }] } }`.
  No `approvalUrl`, no `expiresAt`.
- Publication uses the existing worker and reconciliation. Listing targets are committed at once
  (as the approval does today) inside the same transaction that records the setup.
- `GET /store-setups/{setupId}` keeps working and also reports `skipped`.

**Approval mode: keep it** (recommendation). Other callers and the manual Loja Pronta path
still use it, removing it means touching the approval page, the bridge `pedido` parameter and
their tests, and it would put chat B on files chat A also needs. The Loja Pronta key simply
sends `mode: "automatic"`. Revisit removal after the automatic flow has run in production.

### 2.6 No-password entry for sales (owner A)

No new endpoint. The "Minhas vendas" button in Loja Pronta links to the existing bridge start
address (`/loja-pronta/start` in `apps/web/src/features/auth/loja-pronta-bridge.server.ts`, under
the auth route prefix). That round trip already authenticates her on Loja Pronta, exchanges the
code and opens a session for a confirmed linked account (`openLinkedAccount`). New accounts from
`POST /accounts` use this authenticated path to reach the dashboard.

### 2.7 `PUT /webhook-endpoint` (scope `webhooks:manage`, owner B)

```json
{ "url": "https://membros.escalashop.com.br/api/sellbridge/events" }
```

- One endpoint per developer key. URL origin must equal `LOJA_PRONTA_BRIDGE_ORIGIN` (http
  localhost allowed only outside production).
- Response `200`: `{ "data": { "url", "secret": "whsec_..." | null, "createdAt" } }`. The secret
  (32 random bytes, base64url) is returned only on first creation or with `?rotate=true`; it is
  stored encrypted with the same helper as marketplace tokens. `DELETE /webhook-endpoint`
  turns delivery off.
- Loja Pronta calls this once from an admin action and saves the secret in its database
  (encrypted) or puts it in its environment. Nobody types it in a chat.

## 3. Webhooks from SellBridge to Loja Pronta (owner B)

Delivery: `POST <url>` with `content-type: application/json`, 5-second timeout. Any `2xx` is
success. Otherwise retries after 1 min, 5 min, 30 min, 2 h and 6 h (6 attempts), then the
delivery is marked failed and visible to SellBridge support. Events are written to an outbox
table in the same transaction as the change and sent by the worker. Order is not guaranteed;
Loja Pronta must accept events in any order and can always re-read `GET /accounts/{subject}` or
`GET /store-setups/{setupId}`.

Headers:

- `SellBridge-Event-Id`: uuid, the same on every retry (dedupe key).
- `SellBridge-Timestamp`: unix seconds of this attempt.
- `SellBridge-Signature`: `v1=` + hex HMAC-SHA256 with the endpoint secret over
  `` `${eventId}.${timestamp}.${rawBody}` ``.

Loja Pronta verifies with a constant-time compare, refuses timestamps more than 300 s away, and
ignores an event id it already processed (answers `200`).

Envelope:

```json
{
  "id": "uuid",
  "type": "store.connected",
  "createdAt": "2026-12-10T07:20:00Z",
  "subject": "lp_user_id",
  "data": {}
}
```

Events and `data`:

| Type                      | `data`                                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `account.created`         | `{ organizationId }`                                                                                                                                                   |
| `account.linked`          | `{ organizationId: null, via: "email" \| "cpf" }`                                                                                                                      |
| `account.confirmed`       | `{ organizationId, confirmedAt }` (the owner of a linked account signed in once)                                                                                       |
| `account.needs_support`   | `{ reason: "loja_pronta_email_in_other_area" \| "loja_pronta_cpf_ambiguous", supportTicketId }`                                                                        |
| `store.connected`         | `{ connectionId, storeId, shopId, shopName, shopUrl }`                                                                                                                 |
| `store.connection_failed` | `{ connectionId, reason: "denied" \| "expired" \| "shop_in_other_account" \| "not_brazil" \| "seller_registration" \| "shop_banned" \| "error" }`                      |
| `setup.product_published` | `{ setupId, productId, listingId, listingUrl, published: n, total: n }`                                                                                                |
| `setup.product_failed`    | `{ setupId, productId, code, published: n, failed: n, total: n }` (`code` includes `no_stock`, `missing_attribute`, `marketplace_rejected`, `image_rejected`, `error`) |
| `setup.completed`         | `{ setupId, published: n, failed: n, skipped: n, shopUrl }` (at least one product live)                                                                                |
| `setup.failed`            | `{ setupId, code, failed: n, skipped: n }` (nothing went live)                                                                                                         |

`total` counts products that were not skipped. Skipped products send `setup.product_failed` with
`code: "no_stock"` right after the setup is created so the card can show them.

B exposes the function other SellBridge code uses to enqueue an event, in
`apps/web/src/features/partner-webhooks/enqueue.server.ts`:

```ts
export async function enqueuePartnerEvent(
  executor: DatabaseExecutor,
  event: {
    type: PartnerEventType;
    subject: string;
    organizationId: string | null;
    data: Record<string, unknown>;
  },
): Promise<void>;
```

It resolves the endpoint from the Loja Pronta link and does nothing when no endpoint is set.

## 4. Loja Pronta side (owner C)

Configuration: `SELLBRIDGE_API_ORIGIN`, `SELLBRIDGE_PARTNER_KEY` (server only), the webhook
secret after `PUT /webhook-endpoint`, and the existing bridge variables.

New tables (Loja Pronta migrations, next free number in that repo):

- `sellbridge_accounts`: user id, subject, outcome, organization id, support ticket id,
  last error, attempts, updated at.
- `sellbridge_onboarding`: user id, niche, terms accepted at, publish authorized at, connection
  id, connection status, shop id, shop url, template id, setup id, setup status, finished at.
- `sellbridge_setup_items`: setup id, product id, status (`queued`, `published`, `failed`,
  `skipped`), code, listing url.
- `sellbridge_event_receipts`: event id (unique), type, received at.

When it calls:

1. **Purchase approved** (`src/features/hotmart/server/process-event.ts`, after the member
   account exists): call `POST /accounts` with `Idempotency-Key: account:<subject>` and
   `cpf` from `buyer.document` when present. On network error or `5xx`, keep the row pending and
   retry on the next login and from the existing recovery job. Never block the purchase.
2. **First access**: after the password change, one screen with both terms and the
   authorization checkbox (unticked, required), then the niche choice. Call
   `POST /accounts/{subject}/consents`. Niches are the distinct `niche` values of
   `store_templates` that have at least one template.
3. **"Sua loja na Shopee"**: a short guide (create the shop on Shopee, then come back) and the
   "Ligar minha loja" button. The server action calls `POST /shopee-connections` and redirects
   to `authorizationUrl`. Return page `/minha-loja/shopee/retorno` shows "Ligando sua loja..."
   and waits for `store.connected` in its own database (polling its own route every 3 s, up to
   60 s, then falls back to `GET /accounts/{subject}`). `result=failed` shows the reason in
   plain Portuguese and the button again.
4. **On `store.connected`**: draw the template with `crypto.randomInt` among templates of her
   niche (any template if the niche became empty), save `templateId`, build the setup body from
   it (profile name, description and logo as the current sender
   `src/features/sellbridge/server/store-setup.ts` already does; products from the template's
   supplier products with title, description and price) and call `POST /store-setups` with
   `mode: "automatic"` and `Idempotency-Key: auto-setup:<subject>:<connectionId>`. The draw is
   done once and stored, so a retry sends the same template.
5. **Progress card**: floating in the member area layout while `setup status` is running;
   "Montando sua loja: 3 de 5 produtos publicados", one line per product, failures in plain
   words. It reads Loja Pronta's own tables (no SellBridge call from the browser), refreshed
   every 5 s. On `setup.completed`: notice "Sua loja está no ar" and the page with the Shopee
   link. On `setup.failed`: "Não conseguimos publicar agora. Nosso suporte já foi avisado." and
   a support contact.
6. **"Minhas vendas"** button, shown once the store is live: link to the SellBridge bridge
   start address (2.6).
7. **Webhook route** `src/app/api/sellbridge/events/route.ts`: verify the signature, dedupe,
   update the tables above, answer `200` fast.

## 5. Ownership for the three build chats

Never edit a file owned by another chat. Generated files (`routeTree.gen.ts`, drizzle
snapshots) are regenerated by whoever merges second, never hand-merged.

**Chat A, SellBridge accounts, terms, authorization, entry**

- `apps/web/src/features/partner-accounts/**` (new)
- `apps/web/src/features/developer-api/endpoints/accounts.server.ts`, `terms.server.ts` (new)
  and their tests
- `apps/web/src/routes/api/dev/v1/accounts/**`, `apps/web/src/routes/api/dev/v1/terms/**` (new)
- `apps/web/src/features/auth/loja-pronta-bridge.server.ts` and its tests (entry path only)
- `packages/database/src/repositories/loja-pronta.ts`, `packages/database/src/schema/partner-accounts.ts` (new)
- Shared files owned by A: `packages/shared/src/developer-api/scopes.ts` (A adds all four scopes
  in its first commit) and `apps/web/src/features/developer-api/endpoints/index.server.ts`
  (A registers its operations; B adds its lines in a final commit after A merges, the only
  sequenced step).
- Migrations `0149` (partner accounts and consents) and `0150` (revoke any shared preview credentials).
- A imports `enqueuePartnerEvent` from B. Until B merges, A codes against the signature in
  section 3 and its tests replace it with a spy.

**Chat B, SellBridge automatic setup, Shopee connection, webhooks out**

- `apps/web/src/features/developer-api/endpoints/store-setups.server.ts` and tests
- `apps/web/src/features/developer-api/endpoints/shopee-connections.server.ts`,
  `webhook-endpoint.server.ts` (new) and tests
- `apps/web/src/routes/api/dev/v1/shopee-connections/**`, `webhook-endpoint*` (new),
  `apps/web/src/routes/api/dev/v1/store-setups/**`
- `apps/web/src/routes/api/oauth/$marketplace/**`, `packages/marketplaces/src/shopee/oauth.ts`
- `apps/web/src/features/partner-webhooks/**` (new), the worker job that delivers them, and the
  automatic-mode branch of the store setup worker code
- `apps/web/src/features/store-setups/**` only if automatic mode needs a shared helper (approval
  page behavior must stay unchanged)
- `packages/database/src/schema/partner-webhooks.ts` (new), the store setup schema columns
- `packages/marketplaces/src/testing/**` for the demo switch (6)
- Migrations `0151` (webhooks, connections and automatic setup) and `0152` (credential cleanup on earlier webhook previews).
- Updates `docs/marketplaces/loja-pronta-store-setup.md` for the automatic mode.

**Chat C, Loja Pronta everything**

- Anything in `HanielCota/loja-pronta-prime`, its own migrations. No SellBridge file.

The webhook migration retains its original timestamp so existing previews keep their data.
Migration `0152` applies credential cleanup to preview databases that had already applied it.

## 6. Local demo plan (both systems on this machine)

- Ports: SellBridge web `3200`, SellBridge worker (no port), Loja Pronta `3100`
  (`next dev --hostname 127.0.0.1 --port 3100`). Never 9090 or 5442; check free ports with
  `netstat` first and kill stale servers on them.
- Databases: a Postgres container `lp-auto-demo-postgres` on port `5460` (5432-5434 and 5442
  are taken; check `netstat` again before starting), two fresh databases `sellbridge_demo` and
  `lojapronta_demo`, migrated and seeded.
- Redis: no shared Redis runs on this machine. Start a container `lp-auto-demo` on port `7200`
  and use DB `0`.
- Bridge: `LOJA_PRONTA_BRIDGE_ORIGIN=http://127.0.0.1:3100` on SellBridge,
  `SELLBRIDGE_API_ORIGIN=http://127.0.0.1:3200` on Loja Pronta, the shared bridge secret and
  partner key as local test values generated by a seed script (never typed in chat).
- Shopee simulated: B adds a demo-only switch (`SELLBRIDGE_DEMO_MARKETPLACES=mock`, refused when
  `NODE_ENV=production`) that registers the mock connector from
  `packages/marketplaces/src/testing/`. With it, `authorizationUrl` points to a local SellBridge
  page `/demo/shopee-authorize` with "Autorizar" / "Recusar" buttons that hits the real callback
  with a fake `code` and `shop_id`. Publication goes through the mock connector, so listings
  "publish" with a delay of a few seconds each.
- AI simulated: in demo mode the attribute filler returns fixed answers; no call to OpenAI or
  DeepSeek.
- Hotmart simulated: a script posts a signed purchase-approved payload to Loja Pronta's existing
  `/api/hotmart/webhook` using the local test secret from Loja Pronta's example config, with a
  fake buyer and CPF. A second variant uses the e-mail of an existing seed seller (linked by
  e-mail) and a third uses a supplier e-mail (needs support).
- Walk: purchase script → log in to Loja Pronta with the temporary password (from the local
  first-access e-mail log) → change it → terms + authorization + niche → "Ligar minha loja" →
  "Autorizar" on the demo page → back in Loja Pronta → progress card fills → "Sua loja está no
  ar" → "Minhas vendas" opens SellBridge logged in.

## 7. Open risks

| Risk in plain words                                                          | What we do                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| We publish in her name without her looking at the products first.            | One clear, separate checkbox with the exact text and version stored (date, IP, device). The store can be edited or paused in SellBridge any time.                                           |
| Shopee may dislike many identical stores, or reject AI-filled details.       | Identical stores are accepted by decision. Failed products show in the card and in SellBridge "Publicações" for a retry; we watch the first real stores closely before opening to everyone. |
| Linking by CPF could join the wrong account if a CPF is mistyped at Hotmart. | Only an exact match with a single account links; the old account gets an e-mail; two matches go to support.                                                                                 |
| Someone with a supplier or staff e-mail buys.                                | Never linked automatically; support handles it.                                                                                                                                             |
| A missed notice leaves the card stuck.                                       | Retries for 9 hours, and Loja Pronta re-reads the status when the page opens.                                                                                                               |
| Stock runs out between the draw and publication.                             | Product is skipped and shown as "sem estoque"; the store goes live with the rest.                                                                                                           |
| The real Shopee app was not tested with this path.                           | Demo uses the simulated Shopee only; a test in a real Brazilian test shop is required before production, as for the existing setup.                                                         |
| The Essencial plan "for free" depends on the purchase staying valid.         | Existing eligibility check with Loja Pronta continues; refunds remove the benefit as today.                                                                                                 |
