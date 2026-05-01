-- Add cover-art columns to music_jobs.
-- coverStatus values: pending|generating|ready|failed (nullable for backfill).

ALTER TABLE "music_jobs"
  ADD COLUMN "coverUrl" TEXT,
  ADD COLUMN "coverPrompt" TEXT,
  ADD COLUMN "coverStatus" VARCHAR(20);
