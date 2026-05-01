import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingPeriod,
  PlanTier,
  PaymentStatus,
  SubscriptionStatus,
} from '@prisma/client';
import Stripe from 'stripe';
import { PrismaService } from '@/prisma/prisma.service';

const TIER_LOOKUP_KEYS: Record<'lite' | 'pro', { monthly: string; yearly: string }> = {
  lite: {
    monthly: 'STRIPE_LOOKUP_LITE_MONTHLY',
    yearly: 'STRIPE_LOOKUP_LITE_YEARLY',
  },
  pro: {
    monthly: 'STRIPE_LOOKUP_PRO_MONTHLY',
    yearly: 'STRIPE_LOOKUP_PRO_YEARLY',
  },
};

/**
 * Stripe billing facade.
 *
 * Responsibilities:
 *  - Lazily initialize the Stripe SDK with the configured secret key.
 *  - On boot, idempotently sync our paid plans to Stripe products/prices and
 *    cache the resulting ids on the Plan rows so subsequent checkout calls
 *    are instant.  Idempotency is provided by Stripe `lookup_key` lookups.
 *  - Open Checkout Sessions for upgrades.
 *  - Open Customer Portal sessions for cancel/manage card.
 *  - Verify and apply webhook events: subscription lifecycle + invoice paid.
 */
@Injectable()
export class StripeService implements OnModuleInit {
  private readonly logger = new Logger(StripeService.name);
  private client: Stripe | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  // -------------------------- lifecycle --------------------------

  async onModuleInit(): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn(
        'STRIPE_SECRET_KEY not set — billing endpoints will return 503 until configured.',
      );
      return;
    }
    try {
      // Validate every cached Stripe id against the current account first —
      // this catches API-key rotations and account migrations so the user
      // never has to manually clear DB columns.
      await this.validateAllPlanCaches();
      await this.ensureSeed();
    } catch (error: any) {
      // Don't crash the app if Stripe is unreachable on boot — operators can
      // call /billing/stripe/sync once it recovers.
      this.logger.warn(`Stripe seed failed on boot: ${error?.message || error}`);
    }
  }

  // -------------------------- self-healing helpers --------------------------

  private isResourceMissing(err: any): boolean {
    if (!err) return false;
    if (err.code === 'resource_missing') return true;
    if (err.statusCode === 404 || err.status === 404) return true;
    const msg = String(err.message || '').toLowerCase();
    return /no such (customer|product|price|subscription|setup_intent|payment_intent|invoice)/.test(
      msg,
    );
  }

  /**
   * Run a Stripe operation with automatic self-healing.  If the operation
   * fails with `resource_missing` (e.g. cached id references a product/price
   * that no longer exists in the active Stripe account), we wipe ALL Stripe
   * cache columns, force-recreate everything via `ensureSeed`, and retry
   * the operation exactly once.  This is the single point that recovers
   * from any "stale cache after key rotation" scenario.
   */
  private async withResourceMissingRetry<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (err: any) {
      if (!this.isResourceMissing(err)) throw err;
      this.logger.warn(
        `Self-heal: Stripe resource_missing — wiping caches and re-seeding (${err.message}).`,
      );
      try {
        await this.fullCacheReset();
      } catch (resetErr: any) {
        this.logger.error(
          `Self-heal failed during cache reset: ${resetErr?.message || resetErr}`,
        );
        throw err;
      }
      // Retry once.  If it fails again we surface the original-shaped error.
      return await operation();
    }
  }

  /**
   * Wipe every Stripe cache column on Plans so the next ensureSeed pass
   * provisions everything fresh.  Per-user customer ids are NOT touched —
   * those are healed in `getOrCreateCustomer` independently.
   */
  private async fullCacheReset(): Promise<void> {
    await this.prisma.plan.updateMany({
      where: { tier: { in: [PlanTier.lite, PlanTier.pro] } },
      data: {
        stripeProductId: null,
        stripePriceMonthlyId: null,
        stripePriceYearlyId: null,
      },
    });
    await this.ensureSeed();
  }

  /**
   * Boot-time defensive sweep: validate every cached id against the current
   * Stripe account.  If a product is gone, clear it AND its derived prices.
   * If a single price is gone, clear just that price.  Subsequent ensureSeed
   * recreates anything that came back null.
   */
  private async validateAllPlanCaches(): Promise<void> {
    const plans = await this.prisma.plan.findMany({
      where: { tier: { in: [PlanTier.lite, PlanTier.pro] } },
    });
    for (const plan of plans) {
      const updates: Record<string, string | null> = {};

      let productMissing = false;
      if (plan.stripeProductId) {
        try {
          const prod = await this.stripe.products.retrieve(plan.stripeProductId);
          // `retrieve` returns Product | DeletedProduct in newer SDK versions.
          // The active-branch type doesn't include `deleted`, so go through
          // `unknown` to read it without TS getting confused.
          if ((prod as unknown as { deleted?: boolean }).deleted) {
            productMissing = true;
          }
        } catch (err: any) {
          if (this.isResourceMissing(err)) productMissing = true;
        }
      }
      if (productMissing) {
        // Wipe all three — child prices reference the gone product.
        updates.stripeProductId = null;
        updates.stripePriceMonthlyId = null;
        updates.stripePriceYearlyId = null;
      } else {
        if (plan.stripePriceMonthlyId) {
          try {
            await this.stripe.prices.retrieve(plan.stripePriceMonthlyId);
          } catch (err: any) {
            if (this.isResourceMissing(err))
              updates.stripePriceMonthlyId = null;
          }
        }
        if (plan.stripePriceYearlyId) {
          try {
            await this.stripe.prices.retrieve(plan.stripePriceYearlyId);
          } catch (err: any) {
            if (this.isResourceMissing(err))
              updates.stripePriceYearlyId = null;
          }
        }
      }

      if (Object.keys(updates).length > 0) {
        await this.prisma.plan.update({ where: { id: plan.id }, data: updates });
      }
    }
  }

  isConfigured(): boolean {
    return Boolean((this.config.get<string>('STRIPE_SECRET_KEY') || '').trim());
  }

  isWebhookConfigured(): boolean {
    return Boolean((this.config.get<string>('STRIPE_WEBHOOK_SECRET') || '').trim());
  }

  /** Lazy SDK accessor — throws when the key is missing so endpoints can return 503. */
  private get stripe(): Stripe {
    if (this.client) return this.client;
    const key = (this.config.get<string>('STRIPE_SECRET_KEY') || '').trim();
    if (!key) {
      throw new BadRequestException('Stripe is not configured on this server.');
    }
    const apiVersion =
      (this.config.get<string>('STRIPE_API_VERSION') || '').trim() || undefined;
    this.client = new Stripe(key, apiVersion ? { apiVersion: apiVersion as any } : undefined);
    return this.client;
  }

  private get currency(): string {
    return (
      (this.config.get<string>('STRIPE_CURRENCY') || 'usd').trim().toLowerCase()
    );
  }

  private get appBaseUrl(): string {
    return (this.config.get<string>('APP_BASE_URL') || 'http://localhost:8081').replace(
      /\/+$/,
      '',
    );
  }

  // -------------------------- seeding --------------------------

  /**
   * Ensure paid plans (lite + pro) have Stripe Product + monthly/yearly Price
   * objects and that their ids are cached on the Plan row.  Free tier is
   * skipped because Stripe Checkout requires a non-zero recurring price.
   */
  async ensureSeed(): Promise<void> {
    // Plans are seeded by PlanService.ensureDefaultPlans() — that runs from
    // any of its public read methods (listPlans / getCurrentPlan).  We don't
    // call it here to avoid a circular service dependency; if no plans yet
    // exist the loop below is simply a no-op and a later call to ensureSeed
    // (triggered by a checkout flow once PlanService has run) will populate
    // the Stripe ids.
    const plans = await this.prisma.plan.findMany({
      where: { tier: { in: [PlanTier.lite, PlanTier.pro] }, isActive: true },
    });

    for (const plan of plans) {
      const tierKey = plan.tier as 'lite' | 'pro';
      const lookup = TIER_LOOKUP_KEYS[tierKey];
      if (!lookup) continue;

      const monthlyLookup = (
        this.config.get<string>(lookup.monthly) || `${tierKey}_monthly_v1`
      ).trim();
      const yearlyLookup = (
        this.config.get<string>(lookup.yearly) || `${tierKey}_yearly_v1`
      ).trim();

      // ---- Product: find by metadata.tier or create ----
      let stripeProductId = plan.stripeProductId || null;
      if (!stripeProductId) {
        const search = await this.stripe.products.search({
          query: `metadata['tier']:'${tierKey}' AND active:'true'`,
          limit: 1,
        });
        stripeProductId = search.data[0]?.id || null;
      }
      if (!stripeProductId) {
        const product = await this.stripe.products.create({
          name: plan.name,
          description: plan.description || undefined,
          metadata: { tier: tierKey },
        });
        stripeProductId = product.id;
      }

      // ---- Prices: lookup_key based ----
      const monthlyPriceId = await this.ensurePrice({
        productId: stripeProductId,
        amount: plan.monthlyPrice,
        interval: 'month',
        lookupKey: monthlyLookup,
      });
      const yearlyPriceId = await this.ensurePrice({
        productId: stripeProductId,
        amount: plan.yearlyPrice,
        interval: 'year',
        lookupKey: yearlyLookup,
      });

      // ---- Cache ids on Plan row ----
      await this.prisma.plan.update({
        where: { id: plan.id },
        data: {
          stripeProductId,
          stripePriceMonthlyId: monthlyPriceId,
          stripePriceYearlyId: yearlyPriceId,
        },
      });
    }

    this.logger.log('Stripe products + prices synced.');
  }

  /**
   * Resolve the live Stripe price id for a (plan, billingPeriod), self-healing
   * any stale cache.  If the cached id no longer exists in Stripe (typically
   * because the account/keys were rotated) we clear the cached fields, re-run
   * `ensureSeed`, and return the freshly minted id.  Throws if seeding still
   * cannot produce one.
   */
  private async resolveLivePriceId(
    planId: string,
    billingPeriod: BillingPeriod,
  ): Promise<string> {
    const pickField = (p: any) =>
      billingPeriod === 'yearly' ? p?.stripePriceYearlyId : p?.stripePriceMonthlyId;

    const plan = await this.prisma.plan.findUnique({ where: { id: planId } });
    let priceId = pickField(plan);

    // Validate the cached id when present — silently invalidate if Stripe
    // returns 404 / resource_missing so the seed run below can replace it.
    if (priceId) {
      try {
        const price = await this.stripe.prices.retrieve(priceId);
        if (price && price.active) return priceId;
        // Inactive price → fall through to re-seed.
      } catch (err: any) {
        if (
          err?.code !== 'resource_missing' &&
          err?.statusCode !== 404
        ) {
          this.logger.warn(
            `Stripe price retrieve failed for ${priceId}: ${err?.message || err}`,
          );
        }
      }
    }

    // Clear stale ids on this plan so ensureSeed treats them as unset.
    await this.prisma.plan.update({
      where: { id: planId },
      data: {
        stripePriceMonthlyId: null,
        stripePriceYearlyId: null,
        // Product id may also be from the old account; clearing forces lookup.
        stripeProductId: null,
      },
    });
    await this.ensureSeed();

    const refreshed = await this.prisma.plan.findUnique({ where: { id: planId } });
    priceId = pickField(refreshed);
    if (!priceId) {
      throw new BadRequestException(
        'Stripe price could not be provisioned — try again shortly.',
      );
    }
    return priceId;
  }

  private async ensurePrice(args: {
    productId: string;
    amount: number;
    interval: 'month' | 'year';
    lookupKey: string;
  }): Promise<string> {
    const { productId, amount, interval, lookupKey } = args;
    const list = await this.stripe.prices.list({
      lookup_keys: [lookupKey],
      active: true,
      limit: 1,
    });
    const existing = list.data[0];
    if (existing) {
      // If price diverged from configured plan amount, archive + recreate so
      // we never silently bill a stale rate.  Lookup_key transfer is allowed
      // by Stripe so the new price keeps the stable id reference.
      if (Math.round(existing.unit_amount || 0) === Math.round(amount * 100)) {
        return existing.id;
      }
      await this.stripe.prices.update(existing.id, { active: false });
    }

    const created = await this.stripe.prices.create({
      product: productId,
      unit_amount: Math.round(amount * 100),
      currency: this.currency,
      recurring: { interval },
      lookup_key: lookupKey,
      transfer_lookup_key: true,
    });
    return created.id;
  }

  // -------------------------- subscription guard --------------------------

  /**
   * Refuse to start a new checkout when the user is already paying for a
   * paid plan whose period hasn't ended.  Free-tier rows don't count —
   * those exist by default for every user.  We allow it once Stripe marks
   * the subscription cancelled or its endDate has passed; the customer
   * portal flow handles the in-between cancellation step.
   */
  private async assertNoActivePaidSubscription(userId: string): Promise<void> {
    const now = new Date();
    const active = await this.prisma.subscription.findFirst({
      where: {
        userId,
        status: 'active',
        NOT: { plan: { tier: PlanTier.free } },
      },
      include: { plan: true },
      orderBy: { endDate: 'desc' },
    });
    if (!active) return;
    // If the period already lapsed treat it as expired and let the new
    // purchase proceed — defensively, we usually update status via webhook
    // but local clocks may run a step ahead of Stripe.
    if (active.endDate && active.endDate <= now) return;

    throw new BadRequestException(
      `You already have an active ${active.plan?.tier ?? 'paid'} subscription` +
        (active.endDate
          ? ` until ${active.endDate.toISOString().slice(0, 10)}`
          : '') +
        '. Cancel it from the billing portal before starting a new one.',
    );
  }

  // -------------------------- customer --------------------------

  /**
   * Returns the Stripe customer id, creating one for the user on first call.
   *
   * If the user row already has a `stripeCustomerId` we verify it still exists
   * in Stripe before reusing — a stale id (e.g. left over after rotating the
   * Stripe account or deleting a test customer) would otherwise cause every
   * subsequent call to fail with "No such customer".  In that case we
   * transparently provision a fresh customer and update the row.
   */
  private async getOrCreateCustomer(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestException('User not found.');

    if (user.stripeCustomerId) {
      try {
        const existing = await this.stripe.customers.retrieve(
          user.stripeCustomerId,
        );
        // Retrieve returns a "deleted" stub when the customer was removed.
        if (
          existing &&
          !(existing as Stripe.DeletedCustomer).deleted
        ) {
          return user.stripeCustomerId;
        }
      } catch (err: any) {
        // 404 / "No such customer" → fall through to create a new one.
        if (err?.code !== 'resource_missing' && err?.statusCode !== 404) {
          this.logger.warn(
            `Stripe customer lookup failed for ${user.stripeCustomerId}: ${err?.message || err}`,
          );
        }
      }
    }

    const customer = await this.stripe.customers.create({
      email: user.email || undefined,
      metadata: { userId: user.id },
    });
    await this.prisma.user.update({
      where: { id: user.id },
      data: { stripeCustomerId: customer.id },
    });
    return customer.id;
  }

  // -------------------------- checkout --------------------------

  async createCheckoutSession(
    userId: string,
    args: {
      tier: 'lite' | 'pro';
      billingPeriod: BillingPeriod;
      successUrl?: string;
      cancelUrl?: string;
    },
  ): Promise<{ url: string; sessionId: string }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Stripe is not configured.');
    }

    const tier = args.tier;
    if (!['lite', 'pro'].includes(tier)) {
      throw new BadRequestException("tier must be 'lite' or 'pro'.");
    }
    const billingPeriod: BillingPeriod = args.billingPeriod || 'monthly';

    const plan = await this.prisma.plan.findFirst({
      where: { tier: tier as PlanTier, isActive: true },
    });
    if (!plan) throw new BadRequestException(`Plan ${tier} is not active.`);

    // Refuse to spin up another checkout when an active paid subscription
    // still has runtime left.  The user must cancel the current one first
    // (Stripe Customer Portal) so we don't double-bill.
    await this.assertNoActivePaidSubscription(userId);

    const successUrl =
      args.successUrl ||
      `${this.appBaseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl =
      args.cancelUrl || `${this.appBaseUrl}/billing/cancelled`;

    // Wrapped in self-heal: any `resource_missing` triggers full cache reset
    // + ensureSeed + retry-once before surfacing.
    return this.withResourceMissingRetry(async () => {
      const priceId = await this.resolveLivePriceId(plan.id, billingPeriod);
      const customerId = await this.getOrCreateCustomer(userId);

      const session = await this.stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: successUrl,
        cancel_url: cancelUrl,
        allow_promotion_codes: true,
        client_reference_id: userId,
        subscription_data: {
          metadata: { userId, tier, billingPeriod },
        },
        metadata: { userId, tier, billingPeriod },
      });

      if (!session.url) {
        throw new BadRequestException('Stripe did not return a checkout URL.');
      }
      return { url: session.url, sessionId: session.id };
    });
  }

  // -------------------------- payment sheet (in-app) --------------------------

  /**
   * Build params for the native PaymentSheet flow.  We:
   *   1. Find/create Customer
   *   2. Mint an EphemeralKey (single-use credential the SDK uses)
   *   3. Create the Subscription with `payment_behavior: default_incomplete`
   *      and `payment_settings.save_default_payment_method: on_subscription`
   *      so Stripe returns a PaymentIntent client_secret on the first invoice
   *
   * The mobile app calls `initPaymentSheet({...})` with these values, then
   * `presentPaymentSheet()`.  Webhook lands the real subscription into our DB.
   */
  async createPaymentSheet(
    userId: string,
    args: { tier: 'lite' | 'pro'; billingPeriod: BillingPeriod },
  ): Promise<{
    publishableKey: string;
    customer: string;
    ephemeralKey: string;
    paymentIntent: string;
    subscriptionId: string;
  }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Stripe is not configured.');
    }
    const tier = args.tier;
    if (!['lite', 'pro'].includes(tier)) {
      throw new BadRequestException("tier must be 'lite' or 'pro'.");
    }
    const billingPeriod: BillingPeriod = args.billingPeriod || 'monthly';

    const plan = await this.prisma.plan.findFirst({
      where: { tier: tier as PlanTier, isActive: true },
    });
    if (!plan) throw new BadRequestException(`Plan ${tier} is not active.`);

    // Same guard as the hosted Checkout path — block new sheets while a
    // paid subscription is still live.
    await this.assertNoActivePaidSubscription(userId);

    // Wrapped in self-heal: any `resource_missing` along the chain triggers
    // a full cache reset + ensureSeed + retry-once.
    return this.withResourceMissingRetry(async () => {
      return this.buildPaymentSheet(userId, plan.id, tier, billingPeriod);
    });
  }

  private async buildPaymentSheet(
    userId: string,
    planId: string,
    tier: 'lite' | 'pro',
    billingPeriod: BillingPeriod,
  ): Promise<{
    publishableKey: string;
    customer: string;
    ephemeralKey: string;
    paymentIntent: string;
    subscriptionId: string;
  }> {
    const priceId = await this.resolveLivePriceId(planId, billingPeriod);
    const customerId = await this.getOrCreateCustomer(userId);

    // Ephemeral key — the SDK uses this to talk directly to Stripe on the
    // user's behalf without exposing the secret key.  We pin to the same API
    // version the SDK was built against.
    const ephemeralKey = await this.stripe.ephemeralKeys.create(
      { customer: customerId },
      {
        apiVersion:
          (this.config.get<string>('STRIPE_API_VERSION') || '').trim() ||
          undefined,
      },
    );

    let subscription: Stripe.Subscription;
    try {
      subscription = await this.stripe.subscriptions.create({
        customer: customerId,
        items: [{ price: priceId }],
        // `default_incomplete` defers the actual charge so the SDK can collect
        // a payment method via PaymentSheet, then confirm.  `payment_method_types`
        // is intentionally omitted so Stripe uses automatic payment methods —
        // explicit ['card'] here started 400-ing on certain API versions.
        payment_behavior: 'default_incomplete',
        payment_settings: {
          save_default_payment_method: 'on_subscription',
        },
        expand: ['latest_invoice.payment_intent'],
        metadata: { userId, tier, billingPeriod },
      });
    } catch (err: any) {
      const detail = [
        err?.type && `type=${err.type}`,
        err?.code && `code=${err.code}`,
        err?.param && `param=${err.param}`,
        err?.message && `message=${err.message}`,
      ]
        .filter(Boolean)
        .join(' ');
      this.logger.error(`Stripe subscription.create failed: ${detail}`);
      throw new BadRequestException(
        err?.message ||
          'Stripe rejected the subscription request — check the server log.',
      );
    }

    // Try the expand first.  Some API versions return the PaymentIntent under
    // `latest_invoice.payment_intent`, newer ones moved to `confirmation_secret`.
    // We probe both, and fall back to a fresh `invoices.retrieve` if needed.
    const latestInvoice = subscription.latest_invoice as unknown as
      | {
          id?: string;
          payment_intent?: { client_secret?: string; id?: string } | string;
          confirmation_secret?: { client_secret?: string };
        }
      | string
      | null;
    const expandedPI =
      latestInvoice && typeof latestInvoice === 'object'
        ? (latestInvoice.payment_intent as any)
        : null;

    let clientSecret: string | null =
      typeof expandedPI === 'object' ? expandedPI?.client_secret || null : null;

    if (!clientSecret && latestInvoice && typeof latestInvoice === 'object') {
      clientSecret = latestInvoice.confirmation_secret?.client_secret || null;
    }

    if (!clientSecret) {
      const invoiceId =
        typeof latestInvoice === 'string'
          ? latestInvoice
          : latestInvoice?.id || null;
      if (invoiceId) {
        try {
          const invoice = await this.stripe.invoices.retrieve(invoiceId, {
            expand: ['payment_intent', 'confirmation_secret'],
          });
          const piObj = (invoice as any).payment_intent;
          if (piObj && typeof piObj === 'object') {
            clientSecret = piObj.client_secret || null;
          }
          if (!clientSecret) {
            clientSecret =
              (invoice as any).confirmation_secret?.client_secret || null;
          }
        } catch (err: any) {
          this.logger.warn(
            `Invoice retrieve fallback failed: ${err?.message || err}`,
          );
        }
      }
    }

    if (!clientSecret) {
      throw new BadRequestException(
        'Stripe did not return a payment intent for the new subscription.',
      );
    }

    return {
      publishableKey: this.publishableKey,
      customer: customerId,
      ephemeralKey: ephemeralKey.secret as string,
      paymentIntent: clientSecret,
      subscriptionId: subscription.id,
    };
  }

  /**
   * Pull the user's latest active subscription directly from Stripe and mirror
   * it into our DB.  Mobile calls this immediately after PaymentSheet succeeds
   * so the new plan is reflected without waiting for the webhook.  Webhooks
   * still arrive moments later — `applySubscriptionUpsert` is idempotent so
   * the second update is harmless.
   */
  async syncFromStripe(userId: string): Promise<{
    plan: string | null;
    status: string | null;
  }> {
    if (!this.isConfigured()) {
      return { plan: null, status: null };
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.stripeCustomerId) {
      return { plan: null, status: null };
    }

    try {
      const subs = await this.stripe.subscriptions.list({
        customer: user.stripeCustomerId,
        status: 'all',
        limit: 5,
        expand: ['data.items.data.price'],
      });
      // Prefer active/trialing; fall back to most recently created.
      const sorted = [...subs.data].sort((a, b) => b.created - a.created);
      const active =
        sorted.find((s) => s.status === 'active' || s.status === 'trialing') ||
        sorted[0];
      if (!active) return { plan: null, status: null };

      await this.applySubscriptionUpsert(active);

      // Resolve the new plan tier from the upserted row.
      const subRow = await this.prisma.subscription.findUnique({
        where: { stripeSubscriptionId: active.id },
        include: { plan: true },
      });
      return {
        plan: subRow?.plan?.tier || null,
        status: subRow?.status || active.status || null,
      };
    } catch (err: any) {
      this.logger.warn(`syncFromStripe failed: ${err?.message || err}`);
      return { plan: null, status: null };
    }
  }

  /**
   * Pull the user's recent Stripe invoices and mirror any that are missing
   * from our DB.  Webhooks are the canonical source of truth, but this acts
   * as a backfill so the InvoicesScreen always reflects what Stripe has —
   * even when running without a webhook forwarder (Stripe CLI / public URL).
   *
   * Returns the number of new payment rows created so callers can decide
   * whether to refresh their list.
   */
  async syncInvoicesFromStripe(
    userId: string,
    limit = 25,
  ): Promise<{
    synced: number;
    customerId: string | null;
    fetched: number;
    statuses: string[];
    skipped: number;
    error: string | null;
  }> {
    const result = {
      synced: 0,
      customerId: null as string | null,
      fetched: 0,
      statuses: [] as string[],
      skipped: 0,
      error: null as string | null,
    };
    if (!this.isConfigured()) {
      result.error = 'stripe-not-configured';
      return result;
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.stripeCustomerId) {
      result.error = 'user-has-no-stripe-customer';
      this.logger.log(
        `syncInvoicesFromStripe: user ${userId} has no stripeCustomerId yet — nothing to sync.`,
      );
      return result;
    }
    result.customerId = user.stripeCustomerId;

    let invoices: Stripe.ApiList<Stripe.Invoice>;
    try {
      invoices = await this.stripe.invoices.list({
        customer: user.stripeCustomerId,
        limit,
      });
    } catch (err: any) {
      result.error = `list-failed: ${err?.message || err}`;
      if (!this.isResourceMissing(err)) {
        this.logger.warn(
          `syncInvoicesFromStripe list failed for customer ${user.stripeCustomerId}: ${err?.message || err}`,
        );
      }
      return result;
    }

    result.fetched = invoices.data.length;
    result.statuses = invoices.data.map(
      (inv) => `${inv.id}:${inv.status}:${inv.amount_paid}/${inv.amount_due}`,
    );
    this.logger.log(
      `syncInvoicesFromStripe customer=${user.stripeCustomerId} fetched=${result.fetched} statuses=[${result.statuses.join(', ')}]`,
    );

    for (const invoice of invoices.data) {
      const status: PaymentStatus =
        invoice.status === 'paid'
          ? 'succeeded'
          : invoice.status === 'open' || invoice.status === 'draft'
            ? 'pending'
            : invoice.status === 'uncollectible' || invoice.status === 'void'
              ? 'failed'
              : 'pending';

      try {
        const ok = await this.recordPayment(invoice, status);
        if (ok) result.synced += 1;
        else result.skipped += 1;
      } catch (err: any) {
        this.logger.warn(
          `syncInvoicesFromStripe upsert failed for ${invoice.id}: ${err?.message || err}`,
        );
      }
    }
    this.logger.log(
      `syncInvoicesFromStripe done synced=${result.synced} skipped=${result.skipped}`,
    );
    return result;
  }

  /** Returns the publishable key + currency so mobile can boot StripeProvider. */
  getPublicConfig(): { publishableKey: string; currency: string; configured: boolean } {
    return {
      publishableKey: this.publishableKey,
      currency: this.currency,
      configured: this.isConfigured() && Boolean(this.publishableKey),
    };
  }

  private get publishableKey(): string {
    return (this.config.get<string>('STRIPE_PUBLISHABLE_KEY') || '').trim();
  }

  // -------------------------- cancel / reactivate --------------------------

  /**
   * Schedule the user's active paid subscription to end at the close of the
   * current billing period.  No immediate charge change — the user keeps the
   * paid features until `endDate`, then drops to free.  Idempotent: calling
   * twice on an already-cancelled subscription is a no-op.
   */
  async cancelSubscription(
    userId: string,
  ): Promise<{ status: 'scheduled'; endsAt: Date | null; planTier: string | null }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Stripe is not configured.');
    }
    const sub = await this.prisma.subscription.findFirst({
      where: {
        userId,
        status: 'active',
        NOT: { plan: { tier: PlanTier.free } },
      },
      orderBy: { endDate: 'desc' },
      include: { plan: true },
    });
    if (!sub) {
      throw new BadRequestException('No active paid subscription to cancel.');
    }
    if (!sub.stripeSubscriptionId) {
      // Local-only row (rare).  Just mark cancellation client-side; without
      // a Stripe id we cannot reach Stripe.
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { cancelAtPeriodEnd: true },
      });
      return {
        status: 'scheduled',
        endsAt: sub.endDate,
        planTier: sub.plan?.tier ?? null,
      };
    }

    try {
      await this.stripe.subscriptions.update(sub.stripeSubscriptionId, {
        cancel_at_period_end: true,
      });
    } catch (err: any) {
      throw new BadRequestException(
        err?.message || 'Stripe rejected the cancellation request.',
      );
    }

    const updated = await this.prisma.subscription.update({
      where: { id: sub.id },
      data: { cancelAtPeriodEnd: true },
    });

    return {
      status: 'scheduled',
      endsAt: updated.endDate,
      planTier: sub.plan?.tier ?? null,
    };
  }

  /**
   * Undo a scheduled cancellation — the subscription stays active and renews
   * at `endDate` as normal.  Only works while the period hasn't ended yet.
   */
  async reactivateSubscription(
    userId: string,
  ): Promise<{ status: 'reactivated'; planTier: string | null }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Stripe is not configured.');
    }
    const sub = await this.prisma.subscription.findFirst({
      where: {
        userId,
        cancelAtPeriodEnd: true,
        status: 'active',
        NOT: { plan: { tier: PlanTier.free } },
      },
      orderBy: { endDate: 'desc' },
      include: { plan: true },
    });
    if (!sub) {
      throw new BadRequestException(
        'No subscription is scheduled for cancellation.',
      );
    }
    if (sub.endDate && sub.endDate <= new Date()) {
      throw new BadRequestException(
        'This subscription has already ended — start a new one instead.',
      );
    }

    if (sub.stripeSubscriptionId) {
      try {
        await this.stripe.subscriptions.update(sub.stripeSubscriptionId, {
          cancel_at_period_end: false,
        });
      } catch (err: any) {
        throw new BadRequestException(
          err?.message || 'Stripe rejected the reactivation request.',
        );
      }
    }

    await this.prisma.subscription.update({
      where: { id: sub.id },
      data: { cancelAtPeriodEnd: false },
    });

    return { status: 'reactivated', planTier: sub.plan?.tier ?? null };
  }

  // -------------------------- portal --------------------------

  async createPortalSession(
    userId: string,
    returnUrl?: string,
  ): Promise<{ url: string }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Stripe is not configured.');
    }
    const customerId = await this.getOrCreateCustomer(userId);
    const portal = await this.stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl || `${this.appBaseUrl}/billing/return`,
    });
    return { url: portal.url };
  }

  // -------------------------- webhooks --------------------------

  /**
   * Verify Stripe signature using the raw request body.  Throws on failure;
   * caller must respond with 400.
   */
  constructEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
    const secret = (
      this.config.get<string>('STRIPE_WEBHOOK_SECRET') || ''
    ).trim();
    if (!secret) {
      throw new BadRequestException(
        'STRIPE_WEBHOOK_SECRET is missing — refusing to process webhook.',
      );
    }
    return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
  }

  async handleEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        await this.applyCheckoutCompleted(session);
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription;
        await this.applySubscriptionUpsert(sub);
        break;
      }
      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        await this.applySubscriptionDeleted(sub);
        break;
      }
      case 'invoice.paid': {
        const invoice = event.data.object as Stripe.Invoice;
        await this.applyInvoicePaid(invoice);
        break;
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        await this.applyInvoiceFailed(invoice);
        break;
      }
      default:
        // Unhandled events are fine — Stripe will keep sending only the
        // ones we subscribed to in the dashboard.
        this.logger.debug(`Stripe event ignored: ${event.type}`);
    }
  }

  private async applyCheckoutCompleted(
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    // Subscription mode — actual fulfilment happens via subscription.updated,
    // but we make sure we have the customer id stored on the user.
    const userId =
      (session.metadata?.userId as string | undefined) ||
      (session.client_reference_id as string | undefined) ||
      null;
    const customerId =
      typeof session.customer === 'string' ? session.customer : session.customer?.id;
    if (userId && customerId) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { stripeCustomerId: customerId },
      });
    }
  }

  private async applySubscriptionUpsert(sub: Stripe.Subscription): Promise<void> {
    const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;

    const user = await this.prisma.user.findFirst({
      where: { stripeCustomerId: customerId },
    });
    if (!user) {
      this.logger.warn(
        `Subscription event for unknown customer ${customerId} — user mapping missing.`,
      );
      return;
    }

    const priceId = sub.items.data[0]?.price?.id;
    if (!priceId) return;

    const plan = await this.prisma.plan.findFirst({
      where: {
        OR: [
          { stripePriceMonthlyId: priceId },
          { stripePriceYearlyId: priceId },
        ],
      },
    });
    if (!plan) {
      this.logger.warn(
        `Subscription price ${priceId} did not match any local plan — skipping.`,
      );
      return;
    }

    const billingPeriod: BillingPeriod =
      plan.stripePriceYearlyId === priceId ? 'yearly' : 'monthly';
    const status: SubscriptionStatus =
      sub.status === 'active' || sub.status === 'trialing'
        ? 'active'
        : sub.status === 'canceled' || sub.status === 'unpaid'
          ? 'cancelled'
          : sub.status === 'past_due' || sub.status === 'incomplete'
            ? 'expired'
            : 'active';

    const now = new Date();
    // Stripe SDK v18 dropped `current_period_*` from Subscription's TS types
    // (they moved to per-item in newer API versions); the JSON payload still
    // includes them on legacy API versions, and items[0] is the canonical
    // location going forward.  Try both, then fall back to a 30-day window.
    const subAny = sub as unknown as {
      current_period_start?: number;
      current_period_end?: number;
    };
    const itemPeriod = (sub.items?.data?.[0] as unknown as {
      current_period_start?: number;
      current_period_end?: number;
    }) || {};
    const periodStartUnix =
      subAny.current_period_start ?? itemPeriod.current_period_start;
    const periodEndUnix =
      subAny.current_period_end ?? itemPeriod.current_period_end;
    const periodStart = periodStartUnix
      ? new Date(periodStartUnix * 1000)
      : now;
    const periodEnd = periodEndUnix
      ? new Date(periodEndUnix * 1000)
      : new Date(now.getTime() + 30 * 86400_000);

    await this.prisma.$transaction(async (tx) => {
      // Cancel any other active subscriptions for this user.
      await tx.subscription.updateMany({
        where: {
          userId: user.id,
          status: 'active',
          NOT: { stripeSubscriptionId: sub.id },
        },
        data: { status: 'cancelled', cancelledAt: now },
      });

      const existing = await tx.subscription.findUnique({
        where: { stripeSubscriptionId: sub.id },
      });

      const data = {
        userId: user.id,
        planId: plan.id,
        billingPeriod,
        status,
        startDate: periodStart,
        endDate: periodEnd,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
        cancelledAt: sub.canceled_at ? new Date(sub.canceled_at * 1000) : null,
        nextPaymentDate: periodEnd,
        stripeSubscriptionId: sub.id,
        stripeCustomerId: customerId,
      };

      const upserted = existing
        ? await tx.subscription.update({ where: { id: existing.id }, data })
        : await tx.subscription.create({ data });

      // Refresh quota period bounds + reset usage when entering a new period.
      const quota = await tx.quota.findUnique({ where: { userId: user.id } });
      const newPeriod =
        !quota ||
        !quota.periodEnd ||
        Math.abs(quota.periodEnd.getTime() - periodEnd.getTime()) > 1000;

      if (quota) {
        await tx.quota.update({
          where: { id: quota.id },
          data: {
            subscriptionId: upserted.id,
            periodStart,
            periodEnd,
            ...(newPeriod
              ? {
                  musicGenerationsUsed: 0,
                  chatTokensUsed: 0,
                  videoMinutesUsed: 0,
                  ttsCharactersUsed: 0,
                  sttMinutesUsed: 0,
                }
              : {}),
          },
        });
      } else {
        await tx.quota.create({
          data: {
            userId: user.id,
            subscriptionId: upserted.id,
            periodStart,
            periodEnd,
            musicGenerationsUsed: 0,
          },
        });
      }
    });
  }

  private async applySubscriptionDeleted(sub: Stripe.Subscription): Promise<void> {
    await this.prisma.subscription.updateMany({
      where: { stripeSubscriptionId: sub.id },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelAtPeriodEnd: false,
      },
    });
  }

  private async applyInvoicePaid(invoice: Stripe.Invoice): Promise<void> {
    await this.recordPayment(invoice, 'succeeded');
  }

  private async applyInvoiceFailed(invoice: Stripe.Invoice): Promise<void> {
    await this.recordPayment(invoice, 'failed');
  }

  private async recordPayment(
    invoice: Stripe.Invoice,
    status: PaymentStatus,
  ): Promise<boolean> {
    const customerId =
      typeof invoice.customer === 'string'
        ? invoice.customer
        : invoice.customer?.id;
    if (!customerId) {
      this.logger.warn(
        `recordPayment: invoice ${invoice.id} has no customer — skipping.`,
      );
      return false;
    }

    const user = await this.prisma.user.findFirst({
      where: { stripeCustomerId: customerId },
    });
    if (!user) {
      this.logger.warn(
        `recordPayment: invoice ${invoice.id} customer=${customerId} did not match any user — skipping.  ` +
          'This usually means the user.stripeCustomerId in DB drifted from the active Stripe account.',
      );
      return false;
    }

    // Stripe v18 / API 2024-12-18+: invoice.subscription and invoice.payment_intent
    // were deprecated and removed from TS types.  The data is still in the JSON
    // (top-level on legacy API versions, or under `parent.subscription_details`
    // on the newer ones), so we read both shapes via a loose cast.
    const invAny = invoice as unknown as {
      subscription?: string | { id?: string };
      payment_intent?: string | { id?: string };
      parent?: { subscription_details?: { subscription?: string | { id?: string } } };
    };
    const rawSubscription =
      invAny.subscription ?? invAny.parent?.subscription_details?.subscription;
    const subscriptionStripeId =
      typeof rawSubscription === 'string'
        ? rawSubscription
        : rawSubscription?.id;
    const subscription = subscriptionStripeId
      ? await this.prisma.subscription.findUnique({
          where: { stripeSubscriptionId: subscriptionStripeId },
        })
      : null;

    const rawPaymentIntent = invAny.payment_intent;
    const paymentIntentId =
      typeof rawPaymentIntent === 'string'
        ? rawPaymentIntent
        : rawPaymentIntent?.id || null;

    const invoiceId = invoice.id || null;
    if (!invoiceId) {
      // Draft / preview invoices don't have an id yet — nothing to anchor.
      return false;
    }

    const data = {
      userId: user.id,
      subscriptionId: subscription?.id || null,
      stripeInvoiceId: invoiceId,
      stripePaymentIntent: paymentIntentId,
      stripeCustomerId: customerId,
      amountCents: invoice.amount_paid || invoice.amount_due || 0,
      currency: (invoice.currency || this.currency).toLowerCase(),
      status,
      description: invoice.description || invoice.lines.data[0]?.description || null,
      receiptUrl: (invoice as any).hosted_invoice_url || null,
      paidAt:
        status === 'succeeded' && invoice.status_transitions?.paid_at
          ? new Date(invoice.status_transitions.paid_at * 1000)
          : status === 'succeeded'
            ? new Date()
            : null,
      failureReason:
        status === 'failed'
          ? (invoice.last_finalization_error?.message ||
              (invoice as any).last_payment_error?.message ||
              null)
          : null,
      rawEvent: invoice as any,
    };

    await this.prisma.payment.upsert({
      where: { stripeInvoiceId: invoiceId },
      create: data,
      update: data,
    });

    // Mirror lastPaymentDate on the subscription so list views are accurate.
    if (subscription && status === 'succeeded') {
      await this.prisma.subscription.update({
        where: { id: subscription.id },
        data: { lastPaymentDate: new Date() },
      });
    }
    return true;
  }
}
