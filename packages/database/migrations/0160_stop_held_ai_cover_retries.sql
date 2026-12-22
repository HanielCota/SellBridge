-- Publications held for an AI cover the credit could not pay for stop retrying by themselves
-- (decision of 21/12/2026): each one waits as "Esperando a capa" until its reseller taps
-- "Gerar com a IA". The two texts are AI_COVER_WAITING_REASON and COVER_CHOICE_NEEDED_REASON of
-- packages/shared/src/domain/listing-ai.ts; a test keeps them equal.
DO $$
DECLARE
  moved integer;
BEGIN
  UPDATE "listing_targets"
  SET
    "status" = 'error',
    "error_reason" = 'A capa feita pela IA não ficou pronta, por isso o anúncio não foi ao ar. Toque em Gerar com a IA para tentar de novo.',
    "error_fixed_by" = NULL
  WHERE "status" = 'pending'
    AND "error_reason" = 'Estamos fazendo a foto da capa deste anúncio. Ele vai ao ar sozinho assim que ela ficar pronta.';
  GET DIAGNOSTICS moved = ROW_COUNT;
  RAISE NOTICE 'listing_ai.held_covers_stopped: % publications now wait for the reseller', moved;
END $$;
