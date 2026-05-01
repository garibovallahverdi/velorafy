import { ForbiddenException, Injectable } from '@nestjs/common';
import { BillingPeriod, PlanTier } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { StripeService } from './stripe.service';

/**
 * Plan capability matrix.  Each tier exposes a set of `models` (ACE-Step
 * variants) and `tasks` (music generation features) — surfaced via the API
 * so the client can hide controls and the server can hard-enforce.
 *
 * Tier ladder:
 *   free  -> entry-level: TurboXL only, two basic tasks
 *   lite  -> creator: adds SFT + 5 tasks (no voice clone, no vocal->BGM)
 *   pro   -> all variants + every task
 */
export interface PlanFeatures {
  models: string[];
  tasks: string[];
  voiceCloning: boolean;
  audioToAudio: boolean;
  priorityQueue: boolean;
  customCovers: boolean;
}

const PLAN_FEATURES: Record<'free' | 'lite' | 'pro', PlanFeatures> = {
  free: {
    models: ['xl-turbo'],
    tasks: ['text_to_music', 'cover'],
    voiceCloning: false,
    audioToAudio: false,
    priorityQueue: false,
    customCovers: false,
  },
  lite: {
    models: ['xl-turbo', 'xl-sft'],
    tasks: ['text_to_music', 'cover', 'repaint', 'lyric_edit', 'remix'],
    voiceCloning: false,
    audioToAudio: true,
    priorityQueue: false,
    customCovers: true,
  },
  pro: {
    models: ['xl-turbo', 'xl-sft', 'xl-base'],
    tasks: [
      'text_to_music',
      'cover',
      'repaint',
      'lyric_edit',
      'remix',
      'voice_clone',
      'vocal_to_bgm',
    ],
    voiceCloning: true,
    audioToAudio: true,
    priorityQueue: true,
    customCovers: true,
  },
};

/**
 * Yearly pricing rule: 10% cheaper than 12× monthly.  This keeps a single
 * source of truth so backend, Stripe seed and UI all show the same numbers.
 */
const YEARLY_DISCOUNT_RATIO = 0.9;
function yearlyFromMonthly(monthly: number): number {
  return Math.round(monthly * 12 * YEARLY_DISCOUNT_RATIO * 100) / 100;
}

const DEFAULT_PLANS = [
  {
    id: 'plan-free',
    name: 'Free',
    tier: PlanTier.free,
    description: 'Starter plan — basic models, limited generations',
    monthlyPrice: 0,
    yearlyPrice: 0,
    musicGenerationsLimit: 10,
    features: PLAN_FEATURES.free,
  },
  {
    id: 'plan-lite',
    name: 'Lite',
    tier: PlanTier.lite,
    description: 'For regular creators — Turbo + SFT models, audio editing',
    monthlyPrice: 7.99,
    yearlyPrice: yearlyFromMonthly(7.99),
    musicGenerationsLimit: 150,
    features: PLAN_FEATURES.lite,
  },
  {
    id: 'plan-pro',
    name: 'Pro',
    tier: PlanTier.pro,
    description: 'Full studio — every model, every task, priority rendering',
    monthlyPrice: 19.99,
    yearlyPrice: yearlyFromMonthly(19.99),
    musicGenerationsLimit: 1000,
    features: PLAN_FEATURES.pro,
  },
];

@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeService: StripeService,
  ) {}

  async ensureDefaultPlans(): Promise<void> {
    for (const plan of DEFAULT_PLANS) {
      await this.prisma.plan.upsert({
        where: { tier: plan.tier },
        create: {
          id: plan.id,
          name: plan.name,
          tier: plan.tier,
          description: plan.description,
          monthlyPrice: plan.monthlyPrice,
          yearlyPrice: plan.yearlyPrice,
          musicGenerationsLimit: plan.musicGenerationsLimit,
          features: plan.features as any,
          isActive: true,
        },
        update: {
          name: plan.name,
          description: plan.description,
          monthlyPrice: plan.monthlyPrice,
          yearlyPrice: plan.yearlyPrice,
          musicGenerationsLimit: plan.musicGenerationsLimit,
          features: plan.features as any,
          isActive: true,
        },
      });
    }

    await this.prisma.plan.updateMany({
      where: {
        tier: {
          in: [PlanTier.plus, PlanTier.enterprise],
        },
      },
      data: { isActive: false },
    });
  }

  async listPlans(): Promise<
    {
      id: string;
      name: string;
      tier: PlanTier;
      description: string | null;
      monthlyPrice: number;
      yearlyPrice: number;
      musicGenerationsLimit: number | null;
      isActive: boolean;
      features: PlanFeatures;
    }[]
  > {
    await this.ensureDefaultPlans();
    const plans = await this.prisma.plan.findMany({
      where: {
        isActive: true,
        tier: { in: [PlanTier.free, PlanTier.lite, PlanTier.pro] },
      },
      orderBy: { monthlyPrice: 'asc' },
    });

    return plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      tier: plan.tier,
      description: plan.description,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      musicGenerationsLimit: plan.musicGenerationsLimit,
      isActive: plan.isActive,
      features:
        (plan.features as unknown as PlanFeatures) ||
        PLAN_FEATURES[plan.tier as 'free' | 'lite' | 'pro'] ||
        PLAN_FEATURES.free,
    }));
  }

  /**
   * Resolve feature matrix for a tier — falls back to the in-code default if
   * the DB column is empty (e.g. legacy rows that predate the features field).
   */
  getFeaturesForTier(tier: PlanTier): PlanFeatures {
    const key = (tier as unknown as 'free' | 'lite' | 'pro') ?? 'free';
    return PLAN_FEATURES[key] || PLAN_FEATURES.free;
  }

  async selectPlan(
    userId: string,
    planTier: PlanTier,
    billingPeriod: BillingPeriod = 'monthly',
  ): Promise<{ subscriptionId: string; planName: string; endDate: Date }> {
    await this.ensureDefaultPlans();

    const allowedTiers: PlanTier[] = [PlanTier.free, PlanTier.lite, PlanTier.pro];
    if (!allowedTiers.includes(planTier)) {
      throw new ForbiddenException('Only free, lite and pro plans are available.');
    }

    const plan = await this.prisma.plan.findFirst({
      where: {
        tier: planTier,
        isActive: true,
      },
    });

    if (!plan) {
      throw new ForbiddenException('Selected plan is not available.');
    }

    const now = new Date();
    const endDate = new Date(now);
    if (billingPeriod === 'yearly') {
      endDate.setFullYear(endDate.getFullYear() + 1);
    } else {
      endDate.setMonth(endDate.getMonth() + 1);
    }

    const subscription = await this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: { userId, status: 'active' },
        data: { status: 'cancelled', cancelledAt: now },
      });

      const sub = await tx.subscription.create({
        data: {
          userId,
          planId: plan.id,
          billingPeriod,
          status: 'active',
          startDate: now,
          endDate,
          lastPaymentDate: now,
          nextPaymentDate: endDate,
        },
      });

      const currentQuota = await tx.quota.findUnique({ where: { userId } });
      if (currentQuota) {
        await tx.quota.update({
          where: { id: currentQuota.id },
          data: {
            subscriptionId: sub.id,
            periodStart: now,
            periodEnd: endDate,
            musicGenerationsUsed: 0,
            chatTokensUsed: 0,
            videoMinutesUsed: 0,
            ttsCharactersUsed: 0,
            sttMinutesUsed: 0,
          },
        });
      } else {
        await tx.quota.create({
          data: {
            userId,
            subscriptionId: sub.id,
            periodStart: now,
            periodEnd: endDate,
            musicGenerationsUsed: 0,
          },
        });
      }

      return sub;
    });

    return {
      subscriptionId: subscription.id,
      planName: plan.name,
      endDate,
    };
  }

  /**
   * Paginated history of the user's payments.  Includes succeeded, failed and
   * pending entries so the UI can show a complete invoice trail.
   */
  async listPayments(
    userId: string,
    query: { limit?: number; offset?: number } = {},
  ): Promise<{
    items: Array<{
      id: string;
      status: string;
      amountCents: number;
      currency: string;
      description: string | null;
      receiptUrl: string | null;
      paidAt: Date | null;
      failureReason: string | null;
      createdAt: Date;
      planName: string | null;
      planTier: string | null;
    }>;
    total: number;
    limit: number;
    offset: number;
    _sync: any;
  }> {
    const limit = Math.min(Math.max(Number(query.limit || 20), 1), 100);
    const offset = Math.max(Number(query.offset || 0), 0);

    // Backfill from Stripe before returning the cached list — webhooks may
    // be unconfigured (local dev) yet the user still expects to see their
    // recent payments.  Diagnostic result is folded back into the response
    // under `_sync` so the client (and you) can see why nothing landed.
    let syncDiagnostic: any = null;
    try {
      syncDiagnostic = await this.stripeService.syncInvoicesFromStripe(userId);
    } catch (err: any) {
      syncDiagnostic = { error: err?.message || String(err) };
    }

    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where: { userId },
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        take: limit,
        skip: offset,
        include: {
          subscription: { include: { plan: true } },
        },
      }),
      this.prisma.payment.count({ where: { userId } }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        status: row.status,
        amountCents: row.amountCents,
        currency: row.currency,
        description: row.description,
        receiptUrl: row.receiptUrl,
        paidAt: row.paidAt,
        failureReason: row.failureReason,
        createdAt: row.createdAt,
        planName: row.subscription?.plan?.name || null,
        planTier: row.subscription?.plan?.tier || null,
      })),
      total,
      limit,
      offset,
      _sync: syncDiagnostic,
    };
  }

  async getCurrentPlan(userId: string): Promise<{
    planId: string;
    planName: string;
    tier: PlanTier;
    status: string;
    endDate: Date;
    musicGenerationsLimit: number | null;
    features: PlanFeatures;
    cancelAtPeriodEnd: boolean;
    stripeSubscriptionId: string | null;
  } | null> {
    const sub = await this.prisma.subscription.findFirst({
      where: { userId, status: 'active' },
      orderBy: { endDate: 'desc' },
      include: { plan: true },
    });

    if (!sub) {
      return null;
    }

    return {
      planId: sub.planId,
      planName: sub.plan.name,
      tier: sub.plan.tier,
      status: sub.status,
      endDate: sub.endDate,
      musicGenerationsLimit: sub.plan.musicGenerationsLimit,
      features:
        (sub.plan.features as unknown as PlanFeatures) ||
        this.getFeaturesForTier(sub.plan.tier),
      cancelAtPeriodEnd: !!sub.cancelAtPeriodEnd,
      stripeSubscriptionId: sub.stripeSubscriptionId,
    };
  }
}
