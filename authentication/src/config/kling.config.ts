import { registerAs } from '@nestjs/config';

export default registerAs('kling', () => ({
  accessKey: process.env.KLING_ACCESS_KEY || '',
  secretKey: process.env.KLING_SECRET_KEY || '',
  baseUrl: process.env.KLING_API_BASE_URL || 'https://api-singapore.klingai.com',
  text2videoPath: process.env.KLING_TEXT2VIDEO_PATH || '/v1/videos/text2video',
  image2videoPath: process.env.KLING_IMAGE2VIDEO_PATH || '/v1/videos/image2video',
  statusPathText: process.env.KLING_STATUS_PATH_TEXT || '/v1/videos/text2video/{taskId}',
  statusPathImage: process.env.KLING_STATUS_PATH_IMAGE || '/v1/videos/image2video/{taskId}',
  timeoutMs: Number(process.env.KLING_TIMEOUT_MS || 30000),
  tokenExpiration: Number(process.env.KLING_TOKEN_EXPIRATION || 1800),
}));
