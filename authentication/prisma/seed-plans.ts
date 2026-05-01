import { PrismaClient, PlanTier } from '@prisma/client';

const prisma = new PrismaClient();

const defaultPlans = [
  {
    id: 'plan-free',
    name: 'Free',
    tier: PlanTier.free,
    description: 'Starter plan',
    monthlyPrice: 0,
    yearlyPrice: 0,
    musicGenerationsLimit: 10,
    isActive: true,
  },
  {
    id: 'plan-lite',
    name: 'Lite',
    tier: PlanTier.lite,
    description: 'For regular creators',
    monthlyPrice: 7.99,
    yearlyPrice: 79.99,
    musicGenerationsLimit: 150,
    isActive: true,
  },
  {
    id: 'plan-pro',
    name: 'Pro',
    tier: PlanTier.pro,
    description: 'For power users',
    monthlyPrice: 19.99,
    yearlyPrice: 199.99,
    musicGenerationsLimit: 1000,
    isActive: true,
  },
];

async function main() {
  const now = new Date();
  for (const p of defaultPlans) {
    await prisma.plan.upsert({
      where: { tier: p.tier },
      create: {
        id: p.id,
        name: p.name,
        tier: p.tier,
        description: p.description,
        monthlyPrice: p.monthlyPrice,
        yearlyPrice: p.yearlyPrice,
        musicGenerationsLimit: p.musicGenerationsLimit,
        isActive: p.isActive,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        name: p.name,
        description: p.description,
        monthlyPrice: p.monthlyPrice,
        yearlyPrice: p.yearlyPrice,
        musicGenerationsLimit: p.musicGenerationsLimit,
        isActive: p.isActive,
        updatedAt: now,
      },
    });
  }

  await prisma.plan.updateMany({
    where: { tier: { in: [PlanTier.plus, PlanTier.enterprise] } },
    data: { isActive: false },
  });

  console.log('Plans seeded.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
