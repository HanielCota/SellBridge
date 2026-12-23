CREATE TABLE "shipment_label_files" (
	"shipment_id" uuid PRIMARY KEY NOT NULL,
	"format" text NOT NULL,
	"content_enc" "bytea" NOT NULL,
	"size_bytes" integer NOT NULL,
	"replaced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipment_label_files_format_check" CHECK ("shipment_label_files"."format" in ('pdf','zpl')),
	CONSTRAINT "shipment_label_files_size_check" CHECK ("shipment_label_files"."size_bytes" between 1 and 5242880)
);
--> statement-breakpoint
ALTER TABLE "shipment_label_files" ADD CONSTRAINT "shipment_label_files_shipment_id_order_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."order_shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipment_label_files_created_idx" ON "shipment_label_files" USING btree ("created_at");