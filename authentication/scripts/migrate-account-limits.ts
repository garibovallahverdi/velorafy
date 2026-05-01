// scripts/migrate-account-limits.ts
// Run with: npx ts-node scripts/migrate-account-limits.ts

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

interface AccountLimitStats {
  totalUsers: number;
  usersWithMultipleAccounts: number;
  usersExceedingNewLimit: number;
  providerDistribution: Record<string, number>;
}

async function analyzeCurrentAccounts(): Promise<AccountLimitStats> {
  console.log('📊 Analyzing current account distribution...\n');

  // Get total users
  const totalUsers = await prisma.user.count();

  // Get users with multiple accounts
  const usersWithMultiple = await prisma.$queryRaw<Array<{ user_id: string; account_count: number }>>`
    SELECT user_id, COUNT(*) as account_count
    FROM accounts
    GROUP BY user_id
    HAVING COUNT(*) > 1
  `;

  // Get provider distribution
  const providerStats = await prisma.account.groupBy({
    by: ['provider'],
    _count: { provider: true },
  });

  const providerDistribution = Object.fromEntries(
    providerStats.map(stat => [stat.provider, stat._count.provider])
  );

  // Check users exceeding new limit (assuming limit of 3)
  const NEW_LIMIT = parseInt(process.env.MAX_ACCOUNTS_PER_USER || '3');
  const usersExceedingLimit = await prisma.$queryRaw<Array<{ user_id: string; account_count: number }>>`
    SELECT user_id, COUNT(*) as account_count
    FROM accounts  
    GROUP BY user_id
    HAVING COUNT(*) > ${NEW_LIMIT}
  `;

  const stats: AccountLimitStats = {
    totalUsers,
    usersWithMultipleAccounts: usersWithMultiple.length,
    usersExceedingNewLimit: usersExceedingLimit.length,
    providerDistribution,
  };

  // Display analysis
  console.log('📈 Current Account Statistics:');
  console.log(`   Total Users: ${stats.totalUsers}`);
  console.log(`   Users with Multiple Accounts: ${stats.usersWithMultipleAccounts}`);
  console.log(`   Users Exceeding New Limit (${NEW_LIMIT}): ${stats.usersExceedingNewLimit}`);
  console.log('\n📊 Provider Distribution:');
  Object.entries(stats.providerDistribution).forEach(([provider, count]) => {
    console.log(`   ${provider}: ${count} accounts`);
  });

  if (stats.usersExceedingNewLimit > 0) {
    console.log('\n⚠️  Warning: Some users will exceed the new limit!');
    console.log('   Consider grandfathering existing users or increasing the limit.');
  }

  return stats;
}

async function migrateAccountLimits(strategy: 'enforce' | 'grandfather' | 'notify' = 'notify'): Promise<void> {
  const NEW_LIMIT = parseInt(process.env.MAX_ACCOUNTS_PER_USER || '3');
  
  console.log(`\n🔧 Starting account limits migration with strategy: ${strategy}`);
  console.log(`   New Limit: ${NEW_LIMIT} accounts per user\n`);

  // Get users exceeding the new limit
  const exceedingUsers = await prisma.$queryRaw<Array<{ 
    user_id: string; 
    email: string;
    account_count: number;
  }>>`
    SELECT 
      u.id as user_id,
      u.email,
      COUNT(a.id) as account_count
    FROM users u
    LEFT JOIN accounts a ON u.id = a.user_id
    GROUP BY u.id, u.email
    HAVING COUNT(a.id) > ${NEW_LIMIT}
    ORDER BY account_count DESC
  `;

  if (exceedingUsers.length === 0) {
    console.log('✅ All users are within the new account limit. No migration needed.');
    return;
  }

  console.log(`🔍 Found ${exceedingUsers.length} users exceeding the new limit:`);
  exceedingUsers.forEach(user => {
    console.log(`   ${user.email}: ${user.account_count} accounts`);
  });

  switch (strategy) {
    case 'enforce':
      await enforceNewLimits(exceedingUsers, NEW_LIMIT);
      break;
    
    case 'grandfather':
      await grandfatherExistingUsers(exceedingUsers);
      break;
    
    case 'notify':
      await notifyUsersAboutLimits(exceedingUsers, NEW_LIMIT);
      break;
  }
}

async function enforceNewLimits(
  exceedingUsers: Array<{ user_id: string; email: string; account_count: number }>,
  newLimit: number
): Promise<void> {
  console.log('\n🚨 ENFORCING new limits (this will remove accounts!)');
  
  for (const user of exceedingUsers) {
    console.log(`\n📝 Processing ${user.email} (${user.account_count} accounts)...`);
    
    // Get user's accounts ordered by creation date (keep oldest)
    const userAccounts = await prisma.account.findMany({
      where: { userId: user.user_id },
      orderBy: { createdAt: 'asc' },
    });

    // Keep LOCAL account and oldest accounts up to the limit
    const localAccount = userAccounts.find(acc => acc.provider === 'LOCAL');
    const otherAccounts = userAccounts.filter(acc => acc.provider !== 'LOCAL');
    
    let accountsToKeep = localAccount ? [localAccount] : [];
    const remainingSlots = newLimit - accountsToKeep.length;
    
    accountsToKeep = accountsToKeep.concat(
      otherAccounts.slice(0, remainingSlots)
    );

    const accountsToRemove = userAccounts.filter(
      acc => !accountsToKeep.includes(acc)
    );

    if (accountsToRemove.length > 0) {
      console.log(`   Removing ${accountsToRemove.length} accounts:`);
      accountsToRemove.forEach(acc => {
        console.log(`     - ${acc.provider} (created: ${acc.createdAt.toISOString()})`);
      });

      // Remove excess accounts
      await prisma.account.deleteMany({
        where: {
          id: { in: accountsToRemove.map(acc => acc.id) },
        },
      });

      // Log the enforcement action
      for (const removedAccount of accountsToRemove) {
        await prisma.auditLog.create({
          data: {
            userId: user.user_id,
            action: 'ACCOUNT_LIMIT_ENFORCEMENT',
            entity: 'Account',
            entityId: removedAccount.id,
            details: {
              provider: removedAccount.provider,
              reason: 'Exceeded new account limit',
              newLimit,
              previousCount: user.account_count,
            },
          },
        });
      }
    }
  }

  console.log('\n✅ Account limit enforcement completed.');
}

async function grandfatherExistingUsers(
  exceedingUsers: Array<{ user_id: string; email: string; account_count: number }>
): Promise<void> {
  console.log('\n👴 GRANDFATHERING existing users (they keep their accounts)');

  // Add a flag to users who exceed the limit
  for (const user of exceedingUsers) {
    await prisma.user.update({
      where: { id: user.user_id },
      data: {
        preferences: {
          grandfathered_account_limit: true,
          original_account_count: user.account_count,
          grandfathered_at: new Date().toISOString(),
        }
      }
    });

    console.log(`   ✅ ${user.email}: Grandfathered with ${user.account_count} accounts`);
  }

  console.log('\n✅ Grandfathering completed. These users can keep all accounts but cannot add new ones beyond the limit.');
}

async function notifyUsersAboutLimits(
  exceedingUsers: Array<{ user_id: string; email: string; account_count: number }>,
  newLimit: number
): Promise<void> {
  console.log('\n📧 NOTIFYING users about new account limits');

  for (const user of exceedingUsers) {
    // Create notification record
    await prisma.auditLog.create({
      data: {
        userId: user.user_id,
        action: 'ACCOUNT_LIMIT_NOTIFICATION',
        entity: 'User',
        entityId: user.user_id,
        details: {
          currentAccounts: user.account_count,
          newLimit,
          message: `Your account has ${user.account_count} linked providers, but the new limit is ${newLimit}. Please consider unlinking some accounts.`,
          notificationSent: new Date().toISOString(),
        },
      },
    });

    console.log(`   📩 ${user.email}: Notification logged (${user.account_count} accounts)`);
  }

  console.log('\n✅ User notifications completed. Users have been informed about the new limits.');
  console.log('   💡 Consider implementing in-app notifications or email alerts.');
}

async function generateMigrationReport(): Promise<void> {
  const report = {
    migrationDate: new Date().toISOString(),
    newLimit: parseInt(process.env.MAX_ACCOUNTS_PER_USER || '3'),
    preStats: await analyzeCurrentAccounts(),
    recommendations: [] as string[],
  };

  // Generate recommendations
  if (report.preStats.usersExceedingNewLimit > 0) {
    report.recommendations.push(
      `${report.preStats.usersExceedingNewLimit} users exceed the new limit. Consider grandfathering.`
    );
  }

  if (report.preStats.providerDistribution.LOCAL < report.preStats.totalUsers) {
    report.recommendations.push(
      'Some users lack LOCAL accounts. Ensure they have alternative login methods.'
    );
  }

  if (report.preStats.usersWithMultipleAccounts > report.preStats.totalUsers * 0.3) {
    report.recommendations.push(
      'High percentage of users with multiple accounts. Monitor for service disruption.'
    );
  }

  console.log('\n📋 Migration Report:');
  console.log(JSON.stringify(report, null, 2));

  // Save report to file
  const fs = require('fs');
  fs.writeFileSync(
    `migration-report-${Date.now()}.json`, 
    JSON.stringify(report, null, 2)
  );
}

// Main execution
async function main() {
  console.log('🚀 Account Limits Migration Tool\n');

  const args = process.argv.slice(2);
  const command = args[0] || 'analyze';

  try {
    switch (command) {
      case 'analyze':
        await analyzeCurrentAccounts();
        break;

      case 'migrate':
        const strategy = (args[1] as 'enforce' | 'grandfather' | 'notify') || 'notify';
        await analyzeCurrentAccounts();
        await migrateAccountLimits(strategy);
        break;

      case 'report':
        await generateMigrationReport();
        break;

      default:
        console.log('Usage:');
        console.log('  npm run migrate:accounts analyze          # Analyze current accounts');
        console.log('  npm run migrate:accounts migrate notify   # Notify users about limits');
        console.log('  npm run migrate:accounts migrate grandfather # Grandfather existing users');
        console.log('  npm run migrate:accounts migrate enforce  # Enforce limits (removes accounts!)');
        console.log('  npm run migrate:accounts report           # Generate detailed report');
    }
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main();
}

export { main, analyzeCurrentAccounts, migrateAccountLimits };