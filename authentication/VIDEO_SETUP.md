# Video Generation Setup

## Environment variables

Set these in `authentication/.env` (do not commit secrets):

```
KLING_ACCESS_KEY=your_access_key
KLING_SECRET_KEY=your_secret_key
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_CREATE_PATH=/v1/videos/text2video
KLING_STATUS_PATH=/v1/videos/text2video/{taskId}
KLING_TIMEOUT_MS=30000
KLING_TOKEN_EXPIRATION=1800
REDIS_URL=redis://localhost:6379

# Queue tuning (optional)
VIDEO_SUBMIT_ATTEMPTS=5
VIDEO_SUBMIT_BACKOFF_MS=15000
VIDEO_POLL_DELAY_MS=15000
VIDEO_MAX_POLL_COUNT=120
PUSH_PROVIDER_URL=https://exp.host/--/api/v2/push/send
PUSH_PROVIDER_AUTH_TOKEN=
VIDEO_STORAGE_PATH=./storage/videos
```

Kling authentication uses JWT (HS256). The server generates `Authorization: Bearer <token>` using your access/secret keys.

## Database migration

```
cd authentication
npm run migrate:dev
npm run migrate:generate
```

## Background jobs

The video job processor runs on a cron schedule inside the NestJS app.
Make sure the API service stays up so queued and processing jobs continue.
