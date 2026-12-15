ALTER TABLE "suppliers" ADD COLUMN "on_behalf_set_aside_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipment_invoices" ADD COLUMN "check_erp_before_issuing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Venda à ordem is set aside for now (decision of 15/12/2026): every supplier's note goes to the
-- reseller. Who had chosen it keeps its CFOPs and operations, and is marked to bring it back.
UPDATE "suppliers"
SET "fiscal_profile" = jsonb_set("fiscal_profile", '{invoiceModel}', '"direct"'),
  "on_behalf_set_aside_at" = now()
WHERE "fiscal_profile"->>'invoiceModel' = 'on_behalf';--> statement-breakpoint
-- Notes stopped because the channel did not give the buyer's CPF go back to the queue once, now
-- made out to the reseller. Their old reason said to issue them by hand, so each first looks in
-- the ERP for a note of its order before issuing one.
UPDATE "shipment_invoices"
SET "status" = 'queued',
  "problem" = NULL,
  "attempts" = 0,
  "next_attempt_at" = now(),
  "check_erp_before_issuing" = true
WHERE "kind" = 'direct'
  AND "status" = 'attention'
  AND "problem" IN (
    'O canal de venda não informou o CPF ou CNPJ do comprador. Emita esta nota direto no Bling.',
    'Não deu para ler o CPF ou CNPJ do comprador no canal de venda. Confira se a loja do revendedor está conectada e peça para tentar de novo.'
  );
