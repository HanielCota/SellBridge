CREATE TYPE "public"."stored_log_level" AS ENUM('info', 'warn', 'error');--> statement-breakpoint
CREATE TABLE "server_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "server_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"logged_at" timestamp with time zone NOT NULL,
	"service" "problem_service" NOT NULL,
	"level" "stored_log_level" NOT NULL,
	"event" text NOT NULL,
	"trace_id" text,
	"version" text NOT NULL,
	"line" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "server_logs_logged_at_idx" ON "server_logs" USING btree ("logged_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "server_logs_trace_idx" ON "server_logs" USING btree ("trace_id") WHERE "server_logs"."trace_id" is not null;--> statement-breakpoint
CREATE INDEX "server_logs_event_idx" ON "server_logs" USING btree ("event","logged_at" DESC NULLS LAST);