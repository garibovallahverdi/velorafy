-- CreateEnum
CREATE TYPE "public"."VideoJobStatus" AS ENUM ('queued', 'processing', 'completed', 'failed', 'cancelled');

-- CreateTable
CREATE TABLE "public"."video_jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "style" TEXT,
    "durationSeconds" INTEGER NOT NULL DEFAULT 10,
    "resolution" TEXT NOT NULL DEFAULT '1080p',
    "status" "public"."VideoJobStatus" NOT NULL DEFAULT 'queued',
    "videoUrl" TEXT,
    "thumbnailUrl" TEXT,
    "model" TEXT NOT NULL DEFAULT 'kling-v1',
    "klingTaskId" TEXT,
    "errorMessage" TEXT,
    "notificationSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "video_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."push_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT,
    "deviceId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "video_jobs_userId_idx" ON "public"."video_jobs"("userId");

-- CreateIndex
CREATE INDEX "video_jobs_status_idx" ON "public"."video_jobs"("status");

-- CreateIndex
CREATE INDEX "video_jobs_klingTaskId_idx" ON "public"."video_jobs"("klingTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "push_tokens_token_key" ON "public"."push_tokens"("token");

-- CreateIndex
CREATE INDEX "push_tokens_userId_idx" ON "public"."push_tokens"("userId");

-- CreateIndex
CREATE INDEX "push_tokens_token_idx" ON "public"."push_tokens"("token");

-- AddForeignKey
ALTER TABLE "public"."video_jobs" ADD CONSTRAINT "video_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."push_tokens" ADD CONSTRAINT "push_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
