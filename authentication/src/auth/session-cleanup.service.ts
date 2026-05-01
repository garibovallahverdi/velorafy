import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SessionCleanupService {
  private readonly logger = new Logger(SessionCleanupService.name);
  constructor(private prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async cleanupExpiredSessionsAndDevices() {
    const now = new Date();
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const expiredSessions = await tx.userSession.findMany({
            where: { isActive: true, expiresAt: { lte: now } },
            select: { id: true, deviceId: true, userId: true },
          });

          if (expiredSessions.length) {
            await tx.userSession.updateMany({
              where: { id: { in: expiredSessions.map((s) => s.id) } },
              data: { isActive: false },
            });
          }

          await tx.refreshToken.updateMany({
            where: { isRevoked: false, expiresAt: { lte: now } },
            data: { isRevoked: true },
          });

          const candidateDeviceIds = Array.from(new Set(expiredSessions.map((s) => s.deviceId)));
          if (candidateDeviceIds.length) {
            const stillActive = await tx.userSession.findMany({
              where: { deviceId: { in: candidateDeviceIds }, isActive: true, expiresAt: { gt: now } },
              select: { deviceId: true },
            });
            const activeSet = new Set(stillActive.map((s) => s.deviceId));
            const withValidRefresh = await tx.refreshToken.findMany({
              where: { deviceId: { in: candidateDeviceIds }, isRevoked: false, expiresAt: { gt: now } },
              select: { deviceId: true },
            });
            const validRefreshSet = new Set(withValidRefresh.map((t) => t.deviceId));
            const toDeactivate = candidateDeviceIds.filter((id) => !activeSet.has(id) && !validRefreshSet.has(id));
            if (toDeactivate.length) {
              await tx.device.updateMany({
                where: { id: { in: toDeactivate } },
                data: { isCurrentDevice: false, status: 'INACTIVE' },
              });
            }
          }
        },
        { timeout: 15_000, maxWait: 8_000 },
      );
      this.logger.debug('Expired sessions/tokens cleaned. Idle devices deactivated.');
    } catch (err: any) {
      this.logger.warn(`Session cleanup failed: ${err?.message ?? err}. Will retry next run.`);
    }
  }
}
