import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service'; 

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(
    action: string,
    userId?: string,
    entity?: string,
    entityId?: string,
    details?: any,
    ipAddress?: string,
    userAgent?: string,
  ) {
    await this.prisma.auditLog.create({
      data: {
        action,
        userId,
        entity,
        entityId,
        details,
        ipAddress,
        userAgent,
      },
    });
  }

  async getUserAuditLogs(userId: string, limit: number = 50) {
    return this.prisma.auditLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}