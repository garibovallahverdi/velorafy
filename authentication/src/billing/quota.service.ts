import { ForbiddenException, Injectable } from '@nestjs/common';
import { PlanTier } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { PlanService } from './plan.service';

const DEFAULT_MUSIC_GENERATIONS_LIMIT = 10;

export interface PlanLimits {
  musicGenerationsLimit: number | null;
  planId: string;
  planTier: PlanTier;
}

export interface QuotaState {
  musicGenerationsUsed: number;
  musicGenerationsLimit: number | null;
  planTier: PlanTier;
}

@Injectable()
export class QuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planService: PlanService,
  ) {}

  async getOrCreateQuota(userId: string): Promise<{
    subscriptionId: string;
    quotaId: string;
    planId: string;
    musicGenerationsUsed: number;
    musicGenerationsLimit: number | null;
    periodEnd: Date;
  }> {
    let sub = await this.prisma.subscription.findFirst({
      where: { userId, status: 'active' },
      orderBy: { endDate: 'desc' },
      include: { plan: true, quota: true },
    });

    if (!sub) {
      await this.planService.ensureDefaultPlans();
      const freePlan = await this.prisma.plan.findFirst({
        where: { tier: PlanTier.free, isActive: true },
      });

      if (!freePlan) {
        throw new ForbiddenException('No active free plan configured.');
      }

      const start = new Date();
      const end = new Date(start);
      end.setMonth(end.getMonth() + 1);

      sub = await this.prisma.subscription.create({
        data: {
          userId,
          planId: freePlan.id,
          billingPeriod: 'monthly',
          status: 'active',
          startDate: start,
          endDate: end,
        },
        include: { plan: true, quota: true },
      });
    }

    let quota = sub.quota;
    if (!quota) {
      quota = await this.prisma.quota.create({
        data: {
          userId,
          subscriptionId: sub.id,
          periodStart: sub.startDate,
          periodEnd: sub.endDate,
          musicGenerationsUsed: 0,
        },
      });
    }

    return {
      subscriptionId: sub.id,
      quotaId: quota.id,
      planId: sub.planId,
      musicGenerationsUsed: quota.musicGenerationsUsed,
      musicGenerationsLimit: sub.plan.musicGenerationsLimit,
      periodEnd: quota.periodEnd,
    };
  }

  async getPlanLimits(userId: string): Promise<PlanLimits> {
    const q = await this.getOrCreateQuota(userId);
    const plan = await this.prisma.plan.findUnique({ where: { id: q.planId } });

    if (!plan) {
      return {
        musicGenerationsLimit: DEFAULT_MUSIC_GENERATIONS_LIMIT,
        planId: q.planId,
        planTier: PlanTier.free,
      };
    }

    return {
      musicGenerationsLimit: plan.musicGenerationsLimit,
      planId: plan.id,
      planTier: plan.tier,
    };
  }

  async getQuotaState(userId: string): Promise<QuotaState> {
    const q = await this.getOrCreateQuota(userId);
    const plan = await this.prisma.plan.findUnique({ where: { id: q.planId } });

    return {
      musicGenerationsUsed: q.musicGenerationsUsed,
      musicGenerationsLimit:
        q.musicGenerationsLimit ?? DEFAULT_MUSIC_GENERATIONS_LIMIT,
      planTier: plan?.tier ?? PlanTier.free,
    };
  }

  async checkMusicGenerations(
    userId: string,
    additionalGenerations = 1,
  ): Promise<void> {
    const q = await this.getOrCreateQuota(userId);
    const limit = q.musicGenerationsLimit ?? DEFAULT_MUSIC_GENERATIONS_LIMIT;
    if (q.musicGenerationsUsed + additionalGenerations > limit) {
      throw new ForbiddenException(
        `Music generation limit exceeded. Limit: ${limit}/month, used: ${q.musicGenerationsUsed}.`,
      );
    }
  }

  /**
   * Enforce per-plan task & model gating.  Both checks are independent so the
   * error message is precise — the client knows whether to upgrade for the
   * task or for the model.  Empty inputs are treated as "no constraint",
   * which lets non-music codepaths share the helper.
   */
  async checkMusicFeatureAccess(
    userId: string,
    options: { taskType?: string; modelVariant?: string } = {},
  ): Promise<void> {
    const { taskType, modelVariant } = options;
    if (!taskType && !modelVariant) return;

    const q = await this.getOrCreateQuota(userId);
    const plan = await this.prisma.plan.findUnique({ where: { id: q.planId } });
    const tier = plan?.tier ?? PlanTier.free;
    const features = this.planService.getFeaturesForTier(tier);

    if (taskType) {
      const normalized = taskType === 'text2music' ? 'text_to_music' : taskType;
      if (!features.tasks.includes(normalized)) {
        throw new ForbiddenException(
          `'${normalized}' is not available on the ${tier} plan. Upgrade to unlock it.`,
        );
      }
    }
    if (modelVariant && !features.models.includes(modelVariant)) {
      throw new ForbiddenException(
        `Model variant '${modelVariant}' requires a higher plan than ${tier}.`,
      );
    }
  }

  async consumeMusicGenerations(
    userId: string,
    subscriptionId: string,
    generations = 1,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    if (generations <= 0) {
      return;
    }

    const quota = await this.prisma.quota.findFirst({
      where: { userId, subscriptionId },
    });
    if (!quota) {
      return;
    }

    await this.prisma.$transaction([
      this.prisma.quota.update({
        where: { id: quota.id },
        data: {
          musicGenerationsUsed: { increment: generations },
        },
      }),
      this.prisma.usageLog.create({
        data: {
          userId,
          subscriptionId,
          serviceType: 'music',
          generationsUsed: generations,
          metaData: (meta ?? undefined) as any,
        },
      }),
    ]);
  }
}
