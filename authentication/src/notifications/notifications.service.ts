import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { PrismaService } from '@/prisma/prisma.service';

interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly pushUrl: string;
  private readonly pushAuthToken?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    this.pushUrl =
      this.config.get<string>('PUSH_PROVIDER_URL') ||
      'https://exp.host/--/api/v2/push/send';
    this.pushAuthToken = this.config.get<string>('PUSH_PROVIDER_AUTH_TOKEN');
  }

  async registerPushToken(
    userId: string,
    payload: { token: string; platform?: string; deviceId?: string },
  ) {
    const token = payload.token.trim();
    const now = new Date();

    return this.prisma.pushToken.upsert({
      where: { token },
      create: {
        token,
        userId,
        platform: payload.platform,
        deviceId: payload.deviceId,
        isActive: true,
        lastUsedAt: now,
      },
      update: {
        userId,
        platform: payload.platform,
        deviceId: payload.deviceId,
        isActive: true,
        lastUsedAt: now,
      },
    });
  }

  async unregisterPushToken(userId: string, token: string) {
    const result = await this.prisma.pushToken.updateMany({
      where: { userId, token },
      data: { isActive: false },
    });

    return { success: result.count > 0 };
  }

  async sendVideoReadyNotification(
    userId: string,
    payload: {
      jobId: string;
      videoUrl?: string;
      videoFileUrl?: string;
      thumbnailUrl?: string;
    },
  ) {
    const tokens = await this.prisma.pushToken.findMany({
      where: { userId, isActive: true },
      select: { token: true },
    });

    if (tokens.length === 0) {
      return false;
    }

    const message: PushMessage = {
      title: 'Video ready',
      body: 'Your video has finished rendering.',
      data: {
        type: 'video.completed',
        jobId: payload.jobId,
        videoUrl: payload.videoUrl,
        videoFileUrl: payload.videoFileUrl,
        thumbnailUrl: payload.thumbnailUrl,
      },
    };

    const sent = await this.sendPush(tokens.map((t) => t.token), message);

    if (sent) {
      await this.prisma.pushToken.updateMany({
        where: { userId, isActive: true },
        data: { lastUsedAt: new Date() },
      });
    }

    return sent;
  }

  private async sendPush(tokens: string[], message: PushMessage) {
    const payload = tokens.map((token) => ({
      to: token,
      title: message.title,
      body: message.body,
      data: message.data,
      sound: 'default',
    }));

    try {
      await axios.post(this.pushUrl, payload, {
        headers: {
          'Content-Type': 'application/json',
          ...(this.pushAuthToken
            ? { Authorization: `Bearer ${this.pushAuthToken}` }
            : {}),
        },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `Push delivery failed: ${error?.message || 'unknown error'}`,
      );
      return false;
    }
  }
}
