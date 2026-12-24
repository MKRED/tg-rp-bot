CREATE TABLE "story_memory_versions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "story_memory_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"story_chat_id" bigint NOT NULL,
	"point_id" bigint NOT NULL,
	"previous_id" bigint,
	"covered_through" bigint,
	"source" text NOT NULL,
	"memory" text NOT NULL,
	"pinned" text NOT NULL,
	"request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_memory_versions_request_id_unique" UNIQUE("request_id")
);
--> statement-breakpoint
ALTER TABLE "narrator_templates" ADD COLUMN "memory_prompt" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "story_messages" ADD COLUMN "memory_version_id" bigint;--> statement-breakpoint
ALTER TABLE "story_messages" ADD COLUMN "memory_enabled" boolean;--> statement-breakpoint
ALTER TABLE "story_messages" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "story_settings" ADD COLUMN "compact_portion" integer DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "story_memory_versions" ADD CONSTRAINT "story_memory_versions_story_chat_id_story_chats_id_fk" FOREIGN KEY ("story_chat_id") REFERENCES "public"."story_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_memory_versions" ADD CONSTRAINT "story_memory_versions_point_id_story_messages_id_fk" FOREIGN KEY ("point_id") REFERENCES "public"."story_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_memory_versions" ADD CONSTRAINT "story_memory_versions_previous_id_story_memory_versions_id_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."story_memory_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_memory_versions" ADD CONSTRAINT "story_memory_versions_covered_through_story_messages_id_fk" FOREIGN KEY ("covered_through") REFERENCES "public"."story_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "story_memory_story_idx" ON "story_memory_versions" USING btree ("story_chat_id");--> statement-breakpoint
ALTER TABLE "story_messages" ADD CONSTRAINT "story_messages_request_id_unique" UNIQUE("request_id");
--> statement-breakpoint
UPDATE generation_presets SET max_tokens = 2048 WHERE max_tokens IS NULL;
