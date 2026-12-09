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
