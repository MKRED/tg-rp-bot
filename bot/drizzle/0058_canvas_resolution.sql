ALTER TABLE "image_canvas_items" ADD COLUMN "resolution" integer DEFAULT 1024 NOT NULL;--> statement-breakpoint
ALTER TABLE "image_canvases" ADD COLUMN "resolution" integer DEFAULT 1024 NOT NULL;