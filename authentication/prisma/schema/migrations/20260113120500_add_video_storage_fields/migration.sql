-- Add missing storage columns for VideoJob
ALTER TABLE "public"."video_jobs" ADD COLUMN "videoStoragePath" TEXT;

ALTER TABLE "public"."video_jobs" ADD COLUMN "videoMimeType" TEXT;
