-- User favourites + playlists.

CREATE TABLE "liked_tracks" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "liked_tracks_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "liked_tracks_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "music_jobs"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "liked_tracks_userId_jobId_key"
  ON "liked_tracks" ("userId", "jobId");
CREATE INDEX "liked_tracks_userId_createdAt_idx"
  ON "liked_tracks" ("userId", "createdAt");
CREATE INDEX "liked_tracks_jobId_idx"
  ON "liked_tracks" ("jobId");


CREATE TABLE "playlists" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT,
  "coverColor" VARCHAR(16),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "playlists_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "playlists_userId_createdAt_idx"
  ON "playlists" ("userId", "createdAt");


CREATE TABLE "playlist_items" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "playlistId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "playlist_items_playlistId_fkey"
    FOREIGN KEY ("playlistId") REFERENCES "playlists"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "playlist_items_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "music_jobs"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "playlist_items_playlistId_jobId_key"
  ON "playlist_items" ("playlistId", "jobId");
CREATE INDEX "playlist_items_playlistId_position_idx"
  ON "playlist_items" ("playlistId", "position");
CREATE INDEX "playlist_items_jobId_idx"
  ON "playlist_items" ("jobId");
