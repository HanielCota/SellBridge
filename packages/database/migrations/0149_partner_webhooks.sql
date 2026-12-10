CREATE TABLE "partner_shopee_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"developer_api_key_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"code_verifier" text NOT NULL,
	"return_url" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"store_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "partner_webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"type" text NOT NULL,
	"subject" text NOT NULL,
	"organization_id" text,
	"data" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"last_status_code" integer,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "partner_webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"developer_api_key_id" uuid NOT NULL,
	"url" text NOT NULL,
	"secret_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "mode" text DEFAULT 'approval' NOT NULL;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "skipped_product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "notified_product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partner_shopee_connections" ADD CONSTRAINT "partner_shopee_connections_developer_api_key_id_developer_api_keys_id_fk" FOREIGN KEY ("developer_api_key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_shopee_connections" ADD CONSTRAINT "partner_shopee_connections_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_shopee_connections" ADD CONSTRAINT "partner_shopee_connections_store_id_store_connections_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_webhook_deliveries" ADD CONSTRAINT "partner_webhook_deliveries_endpoint_id_partner_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."partner_webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_webhook_deliveries" ADD CONSTRAINT "partner_webhook_deliveries_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_webhook_endpoints" ADD CONSTRAINT "partner_webhook_endpoints_developer_api_key_id_developer_api_keys_id_fk" FOREIGN KEY ("developer_api_key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_shopee_connections_state_idx" ON "partner_shopee_connections" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "partner_shopee_connections_organization_idx" ON "partner_shopee_connections" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "partner_shopee_connections_key_idx" ON "partner_shopee_connections" USING btree ("developer_api_key_id");--> statement-breakpoint
CREATE INDEX "partner_shopee_connections_store_idx" ON "partner_shopee_connections" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "partner_webhook_deliveries_due_idx" ON "partner_webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "partner_webhook_deliveries_endpoint_idx" ON "partner_webhook_deliveries" USING btree ("endpoint_id");--> statement-breakpoint
CREATE INDEX "partner_webhook_deliveries_organization_idx" ON "partner_webhook_deliveries" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_webhook_endpoints_key_idx" ON "partner_webhook_endpoints" USING btree ("developer_api_key_id");--> statement-breakpoint
CREATE INDEX "developer_store_setups_running_idx" ON "developer_store_setups" USING btree ("mode","finished_at");