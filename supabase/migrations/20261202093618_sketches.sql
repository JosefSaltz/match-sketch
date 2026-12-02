-- Plans are now called sketches. A rename keeps every row, grant and RLS setting; the
-- constraints, index, policy and trigger named after the table are renamed to match.
ALTER TABLE "plans" RENAME TO "sketches";--> statement-breakpoint
ALTER TABLE "sketches" RENAME CONSTRAINT "plans_pkey" TO "sketches_pkey";--> statement-breakpoint
ALTER TABLE "sketches" RENAME CONSTRAINT "plans_owner_id_users_id_fk" TO "sketches_owner_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "sketches" RENAME CONSTRAINT "plans_share_id_unique" TO "sketches_share_id_unique";--> statement-breakpoint
ALTER INDEX "plans_owner_change_seq" RENAME TO "sketches_owner_change_seq";--> statement-breakpoint
ALTER POLICY "plans_select_own" ON "sketches" RENAME TO "sketches_select_own";--> statement-breakpoint
ALTER TRIGGER "plans_bump_change_seq" ON "sketches" RENAME TO "sketches_bump_change_seq";--> statement-breakpoint
ALTER TABLE "ai_drafts" RENAME COLUMN "plan_id" TO "sketch_id";
