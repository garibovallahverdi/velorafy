import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../auth/services/audit.service';
import { CreateUserDto, UpdateUserDto, SuspendUserDto, UserQueryDto, UserStatsDto, PaginatedUsersDto } from './dto/user.dto';
import { UserStatus, UserRole, Prisma } from '@prisma/client';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private auditLogService: AuditService,
  ) {}

  async findAll(query: UserQueryDto): Promise<PaginatedUsersDto> {
    const { page, limit, search, role, status, userType, sortBy, sortOrder } = query;
    
    const skip = (page - 1) * limit;
    const where: Prisma.UserWhereInput = {};

    // Search functionality
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { username: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
      ];
    }

    // Filters
    if (role) where.role = role;
    if (status) where.status = status;
    if (userType) where.userType = userType;

    const orderBy: Prisma.UserOrderByWithRelationInput = {};
    orderBy[sortBy] = sortOrder;

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          accounts: true,
          devices: {
            take: 1,
            orderBy: { lastSeenAt: 'desc' },
          },
          _count: {
            select: {
              sessions: true,
              devices: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: users,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        accounts: true,
        devices: {
          orderBy: { lastSeenAt: 'desc' },
        },
        sessions: {
          where: { isActive: true },
          include: { device: true },
        },
        auditLogs: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        _count: {
          select: {
            sessions: true,
            devices: true,
            refreshTokens: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return user;
  }

  async create(createUserDto: CreateUserDto, adminId: string) {
    const { email, username, phoneNumber, ...userData } = createUserDto;

    // Check if email or username already exists
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [{ email }, { username }, { phoneNumber }],
      },
    });

    if (existingUser) {
      if (existingUser.email === email) {
        throw new ConflictException('Email already exists');
      }
      if (existingUser.username === username) {
        throw new ConflictException('Username already exists');
      }
      if (existingUser.phoneNumber === phoneNumber) {
        throw new ConflictException('Phone number already exists');
      }
    }

    const user = await this.prisma.user.create({
      data: {
        email,
        username,
        phoneNumber,
        ...userData,
      },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_CREATE',
      adminId,
      'User',
      user.id,
      { createdUser: { email, username, role: user.role } }
    );

    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto, adminId: string) {
    const existingUser = await this.findOne(id);

    // Check for email/username conflicts if they are being updated
    if (updateUserDto.email || updateUserDto.username || updateUserDto.phoneNumber) {
      const conflicts = await this.prisma.user.findFirst({
        where: {
          AND: [
            { id: { not: id } },
            {
              OR: [
                updateUserDto.email ? { email: updateUserDto.email } : {},
                updateUserDto.username ? { username: updateUserDto.username } : {},
                updateUserDto.phoneNumber ? { phoneNumber: updateUserDto.phoneNumber } : {},
              ],
            },
          ],
        },
      });

      if (conflicts) {
        throw new ConflictException('Email or username already exists');
      }
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: updateUserDto,
    });

    // Log the action
    await this.auditLogService.log(
      'USER_UPDATE',
      adminId,
      'User',
      user.id,
      {
        previousData: {
          email: existingUser.email,
          username: existingUser.username,
          role: existingUser.role,
          status: existingUser.status,
        },
        updatedData: updateUserDto,
      }
    );

    return user;
  }

  async remove(id: string, adminId: string) {
    const user = await this.findOne(id);

    // Prevent deletion of super admins
    if (user.role === UserRole.SUPER_ADMIN) {
      throw new BadRequestException('Cannot delete super admin users');
    }

    await this.prisma.user.delete({
      where: { id },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_DELETE',
      adminId,
      'User',
      id,
      {
        deletedUser: {
          email: user.email,
          username: user.username,
          role: user.role,
        },
      }
    );

    return { message: 'User deleted successfully' };
  }

  async suspend(id: string, suspendUserDto: SuspendUserDto, adminId: string) {
    const user = await this.findOne(id);

    if (user.role === UserRole.SUPER_ADMIN) {
      throw new BadRequestException('Cannot suspend super admin users');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: {
        status: UserStatus.SUSPENDED,
        suspensionReason: suspendUserDto.suspensionReason,
        suspensionEndDate: suspendUserDto.suspensionEndDate
          ? new Date(suspendUserDto.suspensionEndDate)
          : null,
      },
    });

    // Revoke all active sessions
    await this.prisma.userSession.updateMany({
      where: { userId: id, isActive: true },
      data: { isActive: false },
    });

    // Revoke all refresh tokens
    await this.prisma.refreshToken.updateMany({
      where: { userId: id, isRevoked: false },
      data: { isRevoked: true },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_SUSPEND',
      adminId,
      'User',
      id,
      {
        suspensionReason: suspendUserDto.suspensionReason,
        suspensionEndDate: suspendUserDto.suspensionEndDate,
      }
    );

    return updatedUser;
  }

  async unsuspend(id: string, adminId: string) {
    const user = await this.findOne(id);

    if (user.status !== UserStatus.SUSPENDED) {
      throw new BadRequestException('User is not suspended');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: {
        status: UserStatus.ACTIVE,
        suspensionReason: null,
        suspensionEndDate: null,
      },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_UNSUSPEND',
      adminId,
      'User',
      id
    );

    return updatedUser;
  }

  async ban(id: string, adminId: string) {
    const user = await this.findOne(id);

    if (user.role === UserRole.SUPER_ADMIN) {
      throw new BadRequestException('Cannot ban super admin users');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: { status: UserStatus.BANNED },
    });

    // Revoke all sessions and tokens
    await Promise.all([
      this.prisma.userSession.updateMany({
        where: { userId: id },
        data: { isActive: false },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: id },
        data: { isRevoked: true },
      }),
    ]);

    // Log the action
    await this.auditLogService.log(
      'USER_BAN',
      adminId,
      'User',
      id
    );

    return updatedUser;
  }

  async unban(id: string, adminId: string) {
    const user = await this.findOne(id);

    if (user.status !== UserStatus.BANNED) {
      throw new BadRequestException('User is not banned');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: { status: UserStatus.ACTIVE },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_UNBAN',
      adminId,
      'User',
      id
    );

    return updatedUser;
  }

  async resetTwoFactor(id: string, adminId: string) {
    const user = await this.findOne(id);

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: null,
        twoFactorLoginCode: null,
        twoFactorLoginCodeExpired: null,
      },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_2FA_RESET',
      adminId,
      'User',
      id
    );

    return updatedUser;
  }

  async unlockAccount(id: string, adminId: string) {
    const user = await this.findOne(id);

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: {
        loginAttempts: 0,
        lockUntil: null,
      },
    });

    // Log the action
    await this.auditLogService.log(
      'USER_UNLOCK',
      adminId,
      'User',
      id
    );

    return updatedUser;
  }

  async getUserStats(): Promise<UserStatsDto> {
    const [
      totalUsers,
      statusCounts,
      typeCounts,
      roleCounts,
      verifiedCount,
      twoFactorCount,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.groupBy({
        by: ['status'],
        _count: true,
      }),
      this.prisma.user.groupBy({
        by: ['userType'],
        _count: true,
      }),
      this.prisma.user.groupBy({
        by: ['role'],
        _count: true,
      }),
      this.prisma.user.count({
        where: { emailVerified: true },
      }),
      this.prisma.user.count({
        where: { twoFactorEnabled: true },
      }),
    ]);

    const stats: UserStatsDto = {
      totalUsers,
      activeUsers: statusCounts.find(s => s.status === UserStatus.ACTIVE)?._count || 0,
      inactiveUsers: statusCounts.find(s => s.status === UserStatus.INACTIVE)?._count || 0,
      suspendedUsers: statusCounts.find(s => s.status === UserStatus.SUSPENDED)?._count || 0,
      pendingVerificationUsers: statusCounts.find(s => s.status === UserStatus.PENDING_VERIFICATION)?._count || 0,
      bannedUsers: statusCounts.find(s => s.status === UserStatus.BANNED)?._count || 0,
      individualUsers: typeCounts.find(t => t.userType === 'INDIVIDUAL')?._count || 0,
      corporateUsers: typeCounts.find(t => t.userType === 'CORPORATE')?._count || 0,
      adminUsers: roleCounts.find(r => r.role === UserRole.ADMIN)?._count || 0,
      superAdminUsers: roleCounts.find(r => r.role === UserRole.SUPER_ADMIN)?._count || 0,
      verifiedUsers: verifiedCount,
      twoFactorEnabledUsers: twoFactorCount,
    };

    return stats;
  }

  async getUserDevices(userId: string) {
    const user = await this.findOne(userId);
    
    return this.prisma.device.findMany({
      where: { userId },
      include: {
        locationHistory: {
          take: 5,
          orderBy: { detectedAt: 'desc' },
        },
        sessions: {
          where: { isActive: true },
        },
        _count: {
          select: {
            sessions: true,
          },
        },
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async revokeUserSessions(userId: string, adminId: string) {
    const user = await this.findOne(userId);

    await Promise.all([
      this.prisma.userSession.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true },
      }),
    ]);

    // Log the action
    await this.auditLogService.log(
      'USER_SESSIONS_REVOKE',
      adminId,
      'User',
      userId
    );

    return { message: 'All user sessions revoked successfully' };
  }
}
