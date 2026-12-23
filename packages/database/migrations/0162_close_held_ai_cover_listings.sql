ALTER TABLE "listing_targets" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
-- Every publication still stopped or waiting for the AI cover ends for good (decision of
-- 23/12/2026): nothing sends it again and the product can be published anew. A Shopee ad is one
-- item with all its colours, so it ends whole. Whatever a marketplace already holds stays out. The
-- texts are AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON and CLOSED_LISTING_REASON of
-- packages/shared/src/domain; a test keeps them equal.
DO $$
DECLARE
  closed integer;
BEGIN
  WITH held AS (
    SELECT "id", "tenant_id", "shopee_group_id"
    FROM "listing_targets"
    WHERE "status" IN ('pending', 'error')
      AND "external_id" IS NULL
      AND "creation_started_at" IS NULL
      AND "error_reason" IN (
        'Estamos fazendo a foto da capa deste anúncio. Ele vai ao ar sozinho assim que ela ficar pronta.',
        'A capa feita pela IA não ficou pronta, por isso o anúncio não foi ao ar. Toque em Gerar com a IA para tentar de novo.'
      )
  )
  UPDATE "listing_targets" AS target
  SET
    "status" = 'error',
    "error_reason" = 'Este anúncio não foi ao ar e foi encerrado. Para vender este produto, publique de novo pelo Catálogo.',
    "error_fixed_by" = NULL,
    "closed_at" = now(),
    "updated_at" = now()
  WHERE target."status" IN ('pending', 'error')
    AND target."external_id" IS NULL
    AND target."creation_started_at" IS NULL
    AND (
      target."id" IN (SELECT "id" FROM held)
      OR (target."tenant_id", target."shopee_group_id") IN (
        SELECT "tenant_id", "shopee_group_id" FROM held WHERE "shopee_group_id" IS NOT NULL
      )
    );
  GET DIAGNOSTICS closed = ROW_COUNT;
  RAISE NOTICE 'listing_ai.held_covers_closed: % publications closed', closed;
END $$;
