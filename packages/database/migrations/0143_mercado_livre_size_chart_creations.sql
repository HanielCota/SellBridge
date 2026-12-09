CREATE TABLE "mercado_livre_size_chart_creations" (
	"key" text PRIMARY KEY NOT NULL,
	"chart_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
