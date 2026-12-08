ALTER TABLE "listing_ai_drafts" DROP CONSTRAINT "listing_ai_draft_kind_check";--> statement-breakpoint
DROP INDEX "listing_ai_draft_attempt_idx";--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD COLUMN "family_id" uuid;--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_drafts_family_id_listing_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."listing_families"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_ai_draft_family_attempt_idx" ON "listing_ai_drafts" USING btree ("family_id","attempt") WHERE "listing_ai_drafts"."status" <> 'failed' and "listing_ai_drafts"."family_id" is not null;--> statement-breakpoint
CREATE INDEX "listing_ai_draft_family_idx" ON "listing_ai_drafts" USING btree ("family_id");--> statement-breakpoint
CREATE UNIQUE INDEX "listing_ai_draft_attempt_idx" ON "listing_ai_drafts" USING btree ("tenant_id","supplier_product_id","kind","photo_position","attempt") WHERE "listing_ai_drafts"."status" <> 'failed' and "listing_ai_drafts"."family_id" is null and not ("listing_ai_drafts"."kind" = 'title' and "listing_ai_drafts"."photo_position" = 1);--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_draft_family_check" CHECK ("listing_ai_drafts"."family_id" is null or ("listing_ai_drafts"."kind" = 'title' and "listing_ai_drafts"."photo_position" = 1));--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_draft_kind_check" CHECK ("listing_ai_drafts"."kind" in ('photo', 'description', 'title'));