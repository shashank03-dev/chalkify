CREATE TABLE "share" (
	"token" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"talk" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "share_user_talk" ON "share" USING btree ("user_id","talk");