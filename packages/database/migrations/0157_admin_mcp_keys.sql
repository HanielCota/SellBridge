CREATE TABLE "admin_mcp_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"secret_hash" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admin_mcp_rate_limits" (
	"key_id" uuid NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"requests" integer NOT NULL,
	CONSTRAINT "admin_mcp_rate_limits_key_id_window_start_pk" PRIMARY KEY("key_id","window_start")
);
--> statement-breakpoint
ALTER TABLE "admin_mcp_keys" ADD CONSTRAINT "admin_mcp_keys_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_mcp_keys" ADD CONSTRAINT "admin_mcp_keys_revoked_by_user_id_user_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_mcp_rate_limits" ADD CONSTRAINT "admin_mcp_rate_limits_key_id_admin_mcp_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."admin_mcp_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_mcp_keys_secret_hash_idx" ON "admin_mcp_keys" USING btree ("secret_hash");--> statement-breakpoint
CREATE INDEX "admin_mcp_keys_created_at_idx" ON "admin_mcp_keys" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "admin_mcp_keys_created_by_idx" ON "admin_mcp_keys" USING btree ("created_by_user_id");