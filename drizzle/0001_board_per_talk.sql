-- One board per talk (2026-11-30). Before, a person had one board for every talk. That board now belongs to their most
-- recently edited talk and keeps its old file; someone with a board but no talk gets a talk "Earlier board" for it.
-- Nothing is deleted.
ALTER TABLE "doc" ADD COLUMN "talk" text;--> statement-breakpoint
ALTER TABLE "doc" ADD COLUMN "file" text;--> statement-breakpoint
UPDATE "doc" SET "file" = 'u/' || "user_id" || '/board.json.gz';--> statement-breakpoint
INSERT INTO "talk" ("user_id", "id", "title", "kind", "data", "updated_at")
  SELECT d."user_id", 'earlier-board', 'Earlier board', 'board', '{"keys":{}}'::jsonb, d."updated_at" FROM "doc" d
  WHERE NOT EXISTS (SELECT 1 FROM "talk" t WHERE t."user_id" = d."user_id");--> statement-breakpoint
UPDATE "doc" d SET "talk" = (SELECT t."id" FROM "talk" t WHERE t."user_id" = d."user_id" ORDER BY t."updated_at" DESC, t."id" LIMIT 1);--> statement-breakpoint
ALTER TABLE "doc" ALTER COLUMN "talk" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "doc" ALTER COLUMN "file" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "doc" DROP CONSTRAINT "doc_pkey";--> statement-breakpoint
ALTER TABLE "doc" ADD CONSTRAINT "doc_user_id_talk_pk" PRIMARY KEY("user_id","talk");
