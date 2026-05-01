-- VideoJob: type (text2video/image2video), imageUrl, aspectRatio; resolution default 720p
ALTER TABLE "video_jobs" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'text2video';
ALTER TABLE "video_jobs" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
ALTER TABLE "video_jobs" ADD COLUMN IF NOT EXISTS "aspectRatio" TEXT NOT NULL DEFAULT '16:9';
ALTER TABLE "video_jobs" ALTER COLUMN "resolution" SET DEFAULT '720p';
