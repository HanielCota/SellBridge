CREATE TABLE "developer_store_setups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"approval_token" uuid DEFAULT gen_random_uuid() NOT NULL,
	"key_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"plan" jsonb NOT NULL,
	"tenant_id" text,
	"store_id" uuid,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"publications" jsonb,
	"profile_state" text,
	"profile_error" text,
	"profile_attempts" integer DEFAULT 0 NOT NULL,
	"profile_retry_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD CONSTRAINT "developer_store_setups_key_id_developer_api_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD CONSTRAINT "developer_store_setups_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD CONSTRAINT "developer_store_setups_store_id_store_connections_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD CONSTRAINT "developer_store_setups_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "developer_store_setups_key_request_idx" ON "developer_store_setups" USING btree ("key_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "developer_store_setups_approval_idx" ON "developer_store_setups" USING btree ("approval_token");--> statement-breakpoint
CREATE INDEX "developer_store_setups_profile_idx" ON "developer_store_setups" USING btree ("profile_state","profile_retry_at");