CREATE TABLE "marketplace_claim_sweep_work" (
	"store_connection_id" uuid NOT NULL,
	"external_claim_id" text NOT NULL,
	"queued_at" timestamp with time zone NOT NULL,
	"retry_at" timestamp with time zone NOT NULL,
	CONSTRAINT "claim_sweep_work_pk" PRIMARY KEY("store_connection_id","external_claim_id")
);
--> statement-breakpoint
DROP INDEX "order_shipments_tracking_idx";--> statement-breakpoint
ALTER TABLE "api_events" ALTER COLUMN "sequence" SET DEFAULT 0;--> statement-breakpoint
-- Preserve existing cursors and assign new sequence numbers in commit order within each tenant.
CREATE FUNCTION "assign_api_event_sequence"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('sellbridge/api-events/' || NEW.tenant_id, 0));
  NEW.sequence := nextval('public.api_events_sequence_seq'::regclass);
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "api_events_assign_sequence"
BEFORE INSERT ON "api_events"
FOR EACH ROW EXECUTE FUNCTION "assign_api_event_sequence"();--> statement-breakpoint
ALTER TABLE "store_connections" ADD COLUMN "claim_sweep_searched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "marketplace_claim_sweep_work" ADD CONSTRAINT "claim_sweep_work_store_fk" FOREIGN KEY ("store_connection_id") REFERENCES "public"."store_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketplace_claim_sweep_work_store_queue_idx" ON "marketplace_claim_sweep_work" USING btree ("store_connection_id","queued_at");--> statement-breakpoint
CREATE INDEX "order_shipments_tracking_idx" ON "order_shipments" USING btree ("tracked_at" NULLS FIRST) WHERE "order_shipments"."status" in ('forwarded','accepted','picking','ready','shipped','not_delivered');
