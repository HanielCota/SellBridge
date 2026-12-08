ALTER TABLE "listing_ai_drafts" DROP CONSTRAINT "listing_ai_draft_kind_check";--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_draft_kind_check" CHECK ("listing_ai_drafts"."kind" in ('photo', 'description', 'title'));