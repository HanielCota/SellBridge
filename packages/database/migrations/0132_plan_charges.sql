CREATE TABLE "plan_charges" (
	"charge_id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"status" text NOT NULL,
	"value_cents" integer NOT NULL,
	"due_date" date NOT NULL,
	"paid_on" date,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plan_charges_value_check" CHECK ("plan_charges"."value_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "plan_charges" ADD CONSTRAINT "plan_charges_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_charges_paid_on_idx" ON "plan_charges" USING btree ("paid_on");