// src/auth/auth.service.ts - Enhanced version

import { PrismaService } from '@/prisma/prisma.service';
import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountProvider } from '@prisma/client';
import { AuditService } from './services/audit.service';

@Injectable()
export class AccountService {
  // Configuration constants
  private readonly MAX_ACCOUNTS_PER_USER = 3; // Configurable limit
  private readonly REQUIRED_PROVIDERS = [AccountProvider.LOCAL]; // Must have LOCAL
  private readonly OPTIONAL_PROVIDERS = [
    AccountProvider.GOOGLE,
    AccountProvider.GITHUB,
    AccountProvider.FACEBOOK,
    AccountProvider.APPLE
  ];

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private auditService: AuditService,
  ) {}

  // ============= ENHANCED ACCOUNT LINKING =============

  async linkAccount(
    userId: string,
    provider: AccountProvider,
    providerAccountId: string,
    accessToken?: string,
    refreshToken?: string,
    expiresAt?: Date
  ) {
    // 1. Check if account already exists for this provider
    const existingAccount = await this.prisma.account.findUnique({
      where: {
        userId_provider: {
          userId,
          provider,
        },
      },
    });

    if (existingAccount) {
      throw new ConflictException(`${provider} account already linked`);
    }

    // 2. Check total account limit per user
    const userAccountCount = await this.prisma.account.count({
      where: { userId },
    });

    if (userAccountCount >= this.MAX_ACCOUNTS_PER_USER) {
      throw new BadRequestException(
        `Maximum ${this.MAX_ACCOUNTS_PER_USER} accounts allowed per user`
      );
    }

    // 3. Prevent linking LOCAL account if user already has it
    if (provider === AccountProvider.LOCAL) {
      throw new BadRequestException(
        'LOCAL account cannot be linked. Use registration instead.'
      );
    }

    // 4. Check if provider account is already linked to another user
    const conflictingAccount = await this.prisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId,
        },
      },
    });

    if (conflictingAccount) {
      throw new ConflictException(
        `This ${provider} account is already linked to another user`
      );
    }

    // 5. Rate limiting for account linking (max 2 per hour)
    const recentLinks = await this.prisma.account.count({
      where: {
        userId,
        createdAt: {
          gte: new Date(Date.now() - 60 * 60 * 1000), // Last hour
        },
      },
    });

    if (recentLinks >= 2) {
      throw new BadRequestException(
        'Too many account linking attempts. Please wait 1 hour.'
      );
    }

    // 6. Create the account
    const account = await this.prisma.account.create({
      data: {
        userId,
        provider,
        providerAccountId,
        accessToken,
        refreshToken,
        expiresAt,
      },
    });

    // 7. Log the linking activity
    await this.auditService.log(
      'ACCOUNT_LINKED',
      userId,
      'Account',
      account.id,
      { 
        provider,
        totalAccounts: userAccountCount + 1 
      },
      undefined,
      undefined,
    );

    return {
      message: `${provider} account linked successfully`,
      accountId: account.id,
      totalAccounts: userAccountCount + 1,
    };
  }

  // ============= ACCOUNT MANAGEMENT =============

  async getUserAccountsWithLimits(userId: string) {
    const accounts = await this.prisma.account.findMany({
      where: { userId },
      select: {
        id: true,
        provider: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const hasLocal = accounts.some(acc => acc.provider === AccountProvider.LOCAL);
    const availableProviders = this.OPTIONAL_PROVIDERS.filter(
      provider => !accounts.some(acc => acc.provider === provider)
    );

    return {
      accounts,
      totalAccounts: accounts.length,
      maxAccounts: this.MAX_ACCOUNTS_PER_USER,
      canLinkMore: accounts.length < this.MAX_ACCOUNTS_PER_USER,
      availableProviders,
      hasRequiredLocal: hasLocal,
      accountLimits: {
        current: accounts.length,
        maximum: this.MAX_ACCOUNTS_PER_USER,
        remaining: Math.max(0, this.MAX_ACCOUNTS_PER_USER - accounts.length)
      }
    };
  }

  async unlinkAccount(userId: string, provider: AccountProvider) {
    // 1. Prevent unlinking LOCAL account if it's the only one
    if (provider === AccountProvider.LOCAL) {
      const totalAccounts = await this.prisma.account.count({
        where: { userId },
      });

      if (totalAccounts === 1) {
        throw new BadRequestException(
          'Cannot unlink LOCAL account. It is your only login method.'
        );
      }
    }

    // 2. Check if account exists
    const account = await this.prisma.account.findUnique({
      where: {
        userId_provider: {
          userId,
          provider,
        },
      },
    });

    if (!account) {
      throw new NotFoundException(`${provider} account not found`);
    }

    // 3. Ensure user has at least one login method after unlinking
    const remainingAccounts = await this.prisma.account.count({
      where: {
        userId,
        id: { not: account.id },
      },
    });

    if (remainingAccounts === 0) {
      throw new BadRequestException(
        'Cannot unlink account. You must have at least one login method.'
      );
    }

    // 4. Delete the account
    await this.prisma.account.delete({
      where: { id: account.id },
    });

    // 5. Log the unlinking activity
    await this.auditService.log(
      'ACCOUNT_UNLINKED',
      userId,
      'Account',
      account.id,
      { 
        provider,
        remainingAccounts: remainingAccounts 
      },
      undefined,
      undefined,
    );

    return {
      message: `${provider} account unlinked successfully`,
      remainingAccounts,
    };
  }

  // ============= ADMIN ACCOUNT MANAGEMENT =============

  async getAccountStatistics() {
    const stats = await this.prisma.account.groupBy({
      by: ['provider'],
      _count: {
        provider: true,
      },
    });

    const totalUsers = await this.prisma.user.count();
    const usersWithMultipleAccounts = await this.prisma.$queryRaw`
      SELECT COUNT(DISTINCT user_id) as count
      FROM accounts
      GROUP BY user_id
      HAVING COUNT(*) > 1
    `;

    return {
      providerStats: stats.map(stat => ({
        provider: stat.provider,
        count: stat._count.provider,
      })),
      totalUsers,
      usersWithMultipleAccounts: usersWithMultipleAccounts[0]?.count || 0,
      accountLimits: {
        maxPerUser: this.MAX_ACCOUNTS_PER_USER,
        requiredProviders: this.REQUIRED_PROVIDERS,
        optionalProviders: this.OPTIONAL_PROVIDERS,
      },
    };
  }

  async getUsersExceedingLimits() {
    const users = await this.prisma.$queryRaw`
      SELECT 
        u.id,
        u.email,
        u.username,
        COUNT(a.id) as account_count
      FROM users u
      LEFT JOIN accounts a ON u.id = a."userId"
      GROUP BY u.id, u.email, u.username
      HAVING COUNT(a.id) > ${this.MAX_ACCOUNTS_PER_USER}
      ORDER BY account_count DESC
    `;

    return users;
  }

  // ============= CONFIGURATION METHODS =============

  getAccountLimitsConfig() {
    return {
      maxAccountsPerUser: this.MAX_ACCOUNTS_PER_USER,
      requiredProviders: this.REQUIRED_PROVIDERS,
      optionalProviders: this.OPTIONAL_PROVIDERS,
      rateLimiting: {
        accountLinkingPerHour: 2,
        description: 'Maximum account links per hour per user'
      }
    };
  }

  // ============= VALIDATION HELPERS =============

  private async validateAccountConstraints(userId: string, provider: AccountProvider) {
    const constraints = {
      totalAccounts: await this.prisma.account.count({ where: { userId } }),
      hasLocal: await this.prisma.account.findFirst({
        where: { userId, provider: AccountProvider.LOCAL }
      }),
      recentLinks: await this.prisma.account.count({
        where: {
          userId,
          createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) }
        }
      })
    };

    return {
      canLink: constraints.totalAccounts < this.MAX_ACCOUNTS_PER_USER,
      canUnlink: constraints.totalAccounts > 1,
      hasRequiredLocal: !!constraints.hasLocal,
      withinRateLimit: constraints.recentLinks < 2,
      constraints
    };
  }

  async adminUnlinkAccount(userId: string, provider: AccountProvider) {
  // Admin override - can unlink even if it's the last account
  const account = await this.prisma.account.findUnique({
    where: {
      userId_provider: {
        userId,
        provider,
      },
    },
  });

  if (!account) {
    throw new NotFoundException(`${provider} account not found`);
  }

  await this.prisma.account.delete({
    where: { id: account.id },
  });

  // Log admin action
  await this.auditService.log(
    'ADMIN_ACCOUNT_UNLINKED',
    userId,
    'Account',
    account.id,
    { provider, adminAction: true },
    undefined,
    undefined,
  );

  return {
    message: `${provider} account unlinked by admin`,
    warning: 'User may lose access if this was their only login method',
  };
}
}