CREATE TABLE "report_goals" (
	"tenant_id" text NOT NULL,
	"metric" text NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_goals_tenant_id_metric_pk" PRIMARY KEY("tenant_id","metric"),
	CONSTRAINT "report_goals_value_non_negative" CHECK ("report_goals"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "report_goals" ADD CONSTRAINT "report_goals_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;