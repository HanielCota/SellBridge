CREATE TABLE "partner_accounts" (
	"subject" text PRIMARY KEY NOT NULL,
	"outcome" text NOT NULL,
	"organization_id" text,
	"support_reason" text,
	"support_ticket_id" uuid,
	"developer_api_key_id" uuid,
	"owner_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_accounts_outcome_check" CHECK ("partner_accounts"."outcome" in ('created', 'linked_by_email', 'linked_by_cpf', 'needs_support'))
);
--> statement-breakpoint
CREATE TABLE "partner_idempotency_keys" (
	"developer_api_key_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"operation" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_idempotency_keys_pk" PRIMARY KEY("developer_api_key_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "partner_publish_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"subject" text NOT NULL,
	"text" text NOT NULL,
	"text_version" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"ip" text NOT NULL,
	"user_agent" text NOT NULL,
	"developer_api_key_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "opened_by_partner_bridge" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "uses_default_student_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "partner_accounts" ADD CONSTRAINT "partner_accounts_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_accounts" ADD CONSTRAINT "partner_accounts_support_ticket_id_tickets_id_fk" FOREIGN KEY ("support_ticket_id") REFERENCES "public"."tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_accounts" ADD CONSTRAINT "partner_accounts_developer_api_key_id_developer_api_keys_id_fk" FOREIGN KEY ("developer_api_key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_idempotency_keys" ADD CONSTRAINT "partner_idempotency_keys_developer_api_key_fk" FOREIGN KEY ("developer_api_key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_publish_authorizations" ADD CONSTRAINT "partner_publish_authorizations_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_publish_authorizations" ADD CONSTRAINT "partner_publish_authorizations_developer_api_key_fk" FOREIGN KEY ("developer_api_key_id") REFERENCES "public"."developer_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_accounts_organization_idx" ON "partner_accounts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "partner_accounts_support_ticket_idx" ON "partner_accounts" USING btree ("support_ticket_id");--> statement-breakpoint
CREATE INDEX "partner_accounts_developer_api_key_idx" ON "partner_accounts" USING btree ("developer_api_key_id");--> statement-breakpoint
CREATE INDEX "partner_idempotency_keys_created_idx" ON "partner_idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_publish_authorizations_organization_idx" ON "partner_publish_authorizations" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "partner_publish_authorizations_developer_api_key_idx" ON "partner_publish_authorizations" USING btree ("developer_api_key_id");