-- Add new Lite plan tier
ALTER TYPE "PlanTier" ADD VALUE IF NOT EXISTS 'lite';

-- Plan and quota fields for music generations
ALTER TABLE "plans"
  ADD COLUMN IF NOT EXISTS "musicGenerationsLimit" INTEGER;

ALTER TABLE "quotas"
  ADD COLUMN IF NOT EXISTS "musicGenerationsUsed" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "usage_logs"
  ADD COLUMN IF NOT EXISTS "generationsUsed" INTEGER NOT NULL DEFAULT 0;

-- Music generation status enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MusicJobStatus') THEN
    CREATE TYPE "MusicJobStatus" AS ENUM ('queued', 'processing', 'completed', 'failed');
  END IF;
END $$;

-- Music jobs table
CREATE TABLE IF NOT EXISTS "music_jobs" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "style" TEXT,
  "model" TEXT,
  "taskId" TEXT,
  "status" "MusicJobStatus" NOT NULL DEFAULT 'queued',
  "requestPayload" JSONB,
  "resultPayload" JSONB,
  "errorMessage" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "music_jobs_pkey" PRIMARY KEY ("id")
);

-- Music files table
CREATE TABLE IF NOT EXISTS "music_files" (
  "id" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "supabaseBucket" TEXT NOT NULL,
  "supabasePath" TEXT NOT NULL,
  "publicUrl" TEXT,
  "mimeType" TEXT,
  "sizeBytes" INTEGER,
  "sourceUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "music_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "music_jobs_taskId_key" ON "music_jobs"("taskId");
CREATE INDEX IF NOT EXISTS "music_jobs_userId_createdAt_idx" ON "music_jobs"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "music_jobs_status_idx" ON "music_jobs"("status");
CREATE INDEX IF NOT EXISTS "music_jobs_taskId_idx" ON "music_jobs"("taskId");

CREATE INDEX IF NOT EXISTS "music_files_jobId_idx" ON "music_files"("jobId");
CREATE INDEX IF NOT EXISTS "music_files_userId_createdAt_idx" ON "music_files"("userId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'music_jobs_userId_fkey'
  ) THEN
    ALTER TABLE "music_jobs"
      ADD CONSTRAINT "music_jobs_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'music_files_jobId_fkey'
  ) THEN
    ALTER TABLE "music_files"
      ADD CONSTRAINT "music_files_jobId_fkey"
      FOREIGN KEY ("jobId") REFERENCES "music_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'music_files_userId_fkey'
  ) THEN
    ALTER TABLE "music_files"
      ADD CONSTRAINT "music_files_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
