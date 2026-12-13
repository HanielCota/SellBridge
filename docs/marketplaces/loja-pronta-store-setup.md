# Loja Pronta setup on Shopee

The Loja Pronta server uses a SellBridge developer key with `suppliers:read`,
`store-setups:create`, and `store-setups:read`. The two setup scopes are opt-in.
The existing benefits bridge establishes which verified seller account and workspace can
approve the plan. The bearer token belongs on the Loja Pronta server.

## Send and approve a plan

1. Read `GET /api/dev/v1/suppliers/{supplierId}/choices?selected={ids}`. Use five distinct
   canonical choice IDs. A grouped Shopee model counts as one choice. Its variants all use
   the approved selling price.
2. Send `POST /api/dev/v1/store-setups` with an `Idempotency-Key`. Include the existing bridge
   `subject`, `supplierId`, and exactly five `products` entries with `productId`, `title`,
   `description`, and integer `priceCents` in BRL. Each entry can also provide
   `shopeeAttributeAnswers`. The optional `profile` contains at least one of `name`,
   `description`, or `logo`. The logo is a JPEG or PNG supplied as `{ mime, base64 }` with
   up to 32,768 base64 characters. The request limit is 64 KiB.
3. The `201` response returns `{ data: { setupId, approvalUrl, expiresAt, status } }`.
   The approval link is valid for up to 24 hours or until the key expires. A byte-identical
   retry with the same key returns the original receipt. A changed body with that key
   returns `409`. Use a new key to issue a new plan.
4. Direct the student through the existing SellBridge benefits bridge with the approval token
   from the last path segment of `approvalUrl` in its `pedido` query parameter. An already
   authenticated student can open the approval URL in the linked seller workspace. The page
   previews the listings and branding, checks missing Shopee attributes for the selected shop,
   and asks for an explicit approval before creating listing targets.
5. Poll `GET /api/dev/v1/store-setups/{setupId}` with the key that created the plan. It returns
   per-product listing IDs and statuses, plus the optional profile outcome. The overall state
   is `awaiting_approval`, `expired`, `queued`, `completed`, `partial`, or `failed`.
   A failure code is returned per failed operation. HTTP errors use `application/problem+json`.

The approval and all five sets of listing targets commit together in PostgreSQL. Shopee
publication uses the existing worker and its reconciliation guards. Students can correct and
retry a failed listing from **Publicações**. Profile updates run in the worker and can be
retried from the approved plan. A newer profile approval supersedes older pending profile work
for the same shop.

## Automatic mode (no approval link)

The whole flow, with the account and consent steps, is in
`loja-pronta-automatic-flow.md`. Automatic mode needs the extra scopes `stores:connect`,
`store-setups:auto` and `webhooks:manage` on the same key.

1. Register where events go with `PUT /api/dev/v1/webhook-endpoint` and
   `{ "url": "https://.../api/sellbridge/events" }`. The address must be on the Loja Pronta
   origin of the benefits bridge (https; plain http only on `localhost` or `127.0.0.1`
   outside production). The response shows the signing secret (`whsec_...`) once, on
   creation. Send `"rotate": true` to get a new one. `DELETE` removes the endpoint.
2. Connect the student's Shopee shop with `POST /api/dev/v1/shopee-connections`,
   `{ subject, returnUrl }` and an `Idempotency-Key`. It needs the current terms and a linked
   student. The `201` response carries `connectionId`, `authorizationUrl` (valid 15 minutes)
   and `expiresAt`; a `200` with `status: "already_connected"` means the shop is already
   there. After Shopee, the student lands on `returnUrl?connection=&result=connected|failed`
   (with `reason` on failure: `denied`, `expired`, `not_brazil`, `shop_in_other_account`,
   `seller_registration`, `shop_banned` or `error`). The `store.connected` or `store.connection_failed` event says the same.
3. Send `POST /api/dev/v1/store-setups` with `"mode": "automatic"` and one to five distinct
   products (no `approvalUrl` is issued). The student must have authorized the publication and
   have exactly one connected Shopee shop. Products without stock are skipped (`no_stock`),
   the rest is queued at once, and missing Shopee attributes are filled by the AI. The
   response is `{ setupId, status: "queued", products: [{ productId, status, code }] }`.
   Errors: `412 terms_not_accepted`, `412 publish_authorization_missing`, `412 no_connected_shop`,
   `409 ambiguous_shop`, `409 setup_in_progress` and `422 nothing_to_publish`.
   A supplier that registered each size or colour as its own product ("Chinelo - Azul 36",
   "Chinelo - Azul 37") gets one Shopee item with variations: a planned product outside any
   grid joins its siblings in stock that share the name before the colour and size, the
   category and the start of the SKU, the same reading as the supplier's grouping screen.
   The item's title is the shared name, and every option uses the planned price. A sibling
   that cannot be sold at that price stays out. A group that breaks a listing rule, such as
   more than 20 options, is not formed, and the product is published alone. When two planned
   products are sizes of one item, the item is published once and both report its listings.
4. Follow the events (`setup.product_published`, `setup.product_failed`, then
   `setup.completed` or `setup.failed`) or poll `GET /store-setups/{setupId}`, where a skipped
   product has status `skipped`.

Events are `POST`ed as `{ id, type, createdAt, subject, data }` with the headers
`SellBridge-Event-Id`, `SellBridge-Timestamp` (seconds) and `SellBridge-Signature`:
`v1=` and the hex HMAC-SHA256 of `{id}.{timestamp}.{raw body}` with the endpoint secret.
Answer any `2xx` within 5 seconds. Other answers are retried after 1 minute, 5 minutes,
30 minutes, 2 hours and 6 hours; the same event can arrive twice, so deduplicate by `id`.

### Local demo

`SELLBRIDGE_DEMO_MARKETPLACES=mock` with `pnpm --filter @sellbridge/web dev:demo` and
`pnpm --filter @sellbridge/worker start:demo` replaces Shopee with a local stand-in: the
authorization URL opens `/demo/shopee-authorize` (Autorizar / Recusar), listings "publish"
after a few seconds and the AI answers are skipped. Both entry points refuse to start in
production and refuse every outbound call that is not to this machine (`fetch`, `http` and
`https`): marketplaces, payments, ERP, AI and e-mail all fail locally, only `localhost` and
`127.0.0.1` (Loja Pronta, Postgres, Redis) are reached. `seed:test` needs `NODE_ENV=test` and a
database whose name contains `test`. The creator of the developer key must be listed in
`DEVELOPER_EMAILS`.

## Environment and rollout

Apply the SellBridge migration before starting the updated web and worker processes. Enable
the two setup scopes on the Loja Pronta integration key. Configure the shared benefits bridge
on both applications. Model publication requires the existing SellBridge product grid
configuration. Set `DEEPSEEK_API_KEY` on the Loja Pronta server to enable optional, editable
copy suggestions. The student still reviews and approves all publication content.
Set the same variable on the SellBridge web server to enable optional attribute suggestions
based on the supplier catalog and the chosen Shopee shop's category. The seller confirms those
answers in the approval screen.

Validate publishing, media upload, and profile changes with the configured Shopee partner
in a Brazilian test shop before granting the new scopes to the live integration. The SellBridge
worker requires access to Shopee shop profiles and media space on that partner application.
