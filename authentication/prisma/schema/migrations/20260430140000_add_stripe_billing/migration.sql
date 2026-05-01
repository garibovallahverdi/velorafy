-- Stripe subscription wiring + Payment ledger.

-- =========== Plan: Stripe ids ===========
ALTER TABLE "plans"
  ADD COLUMN "stripeProductId" TEXT,
  ADD COLUMN "stripePriceMonthlyId" TEXT,
  ADD COLUMN "stripePriceYearlyId" TEXT;

-- =========== Subscription: Stripe ids + period bounds ===========
ALTER TABLE "subscriptions"
  ADD COLUMN "stripeSubscriptionId" TEXT,
  ADD COLUMN "stripeCustomerId" TEXT,
  ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "currentPeriodStart" TIMESTAMP(3),
  ADD COLUMN "currentPeriodEnd" TIMESTAMP(3);

CREATE UNIQUE INDEX "subscriptions_stripeSubscriptionId_key"
  ON "subscriptions" ("stripeSubscriptionId");
CREATE INDEX "subscriptions_stripeCustomerId_idx"
  ON "subscriptions" ("stripeCustomerId");

-- =========== User: Stripe customer ===========
ALTER TABLE "users"
  ADD COLUMN "stripeCustomerId" TEXT;
CREATE UNIQUE INDEX "users_stripeCustomerId_key"
  ON "users" ("stripeCustomerId");

-- =========== Payment ledger ===========
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaymentStatus') THEN
    CREATE TYPE "PaymentStatus" AS ENUM ('succeeded', 'failed', 'pending', 'refunded');
  END IF;
END$$;

CREATE TABLE "payments" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "stripeInvoiceId" TEXT,
  "stripePaymentIntent" TEXT,
  "stripeCustomerId" TEXT,
  "amountCents" INTEGER NOT NULL DEFAULT 0,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'usd',
  "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
  "description" TEXT,
  "receiptUrl" TEXT,
  "paidAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "rawEvent" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payments_subscriptionId_fkey" FOREIGN KEY ("subscriptionId")
    REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payments_stripeInvoiceId_key"
  ON "payments" ("stripeInvoiceId");
CREATE INDEX "payments_userId_createdAt_idx"
  ON "payments" ("userId", "createdAt");
CREATE INDEX "payments_subscriptionId_idx"
  ON "payments" ("subscriptionId");
CREATE INDEX "payments_status_idx"
  ON "payments" ("status");
