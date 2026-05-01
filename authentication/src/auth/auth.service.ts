import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from './services/crypto.service';
import { DeviceService, DeviceLocationSnapshot } from './services/device.service';
import {
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  AuthResponse,
  TwoFactorResponse,
  MessageResponse,
  TokenResponse,
  Enable2FAResponse,
  RegenerateBackupCodesResponse,
  BackupCodesResponse,
  UsernameCheckResponse,
} from './dto';
import { EmailService } from '@/email/email.service';
import { AuditService } from './services/audit.service';

type Tx = Parameters<PrismaService['$transaction']>[0] extends (cb: infer CB) => any
  ? CB extends (tx: infer T) => any
    ? T
    : never
  : never;

@Injectable()
export class AuthService {
  // Active device cap removed — kept as a constant so the limit can be
  // re-enabled later by setting this back to a finite number.  With
  // POSITIVE_INFINITY the rejection branch and the eviction loops below
  // never trigger, so users can sign in from any number of devices.
  private readonly MAX_ACTIVE_DEVICES = Number.POSITIVE_INFINITY;

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private cryptoService: CryptoService,
    private deviceService: DeviceService,
    private emailService: EmailService,
    private auditService: AuditService,
  ) {}

  // ============= REGISTRATION =============
  private hasUserDataChanged(existingUser: any, dto: RegisterDto): boolean {
    return (
      existingUser.username !== dto.username ||
      existingUser.firstName !== dto.firstName ||
      existingUser.lastName !== dto.lastName ||
      existingUser.email !== dto.email
    );
  }

  private async hasPasswordChanged(existingAccount: any, newPassword: string): Promise<boolean> {
    if (!existingAccount?.accessToken) return true;
    try {
      return !(await this.cryptoService.comparePassword(newPassword, existingAccount.accessToken));
    } catch {
      return true;
    }
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        email: true,
        firstName: true,
        lastName: true,
        username: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return user;
  }

  async register(dto: RegisterDto, ipAddress: string, userAgent: string): Promise<MessageResponse> {
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { username: dto.username }] },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });

  if (existingUser?.emailVerified) {
  const conflicts: string[] = [];

  if (existingUser.email === dto.email) conflicts.push('Email already registered and verified');
  if (existingUser.username === dto.username) conflicts.push('Username already taken');
  if (existingUser.phoneNumber === dto.phoneNumber) conflicts.push('Phone number already registered');

  // fallback (nadir hallarda: existingUser tapılıb amma match sahə görünmür)
  if (conflicts.length === 0) conflicts.push('User already exists');

  throw new ConflictException(conflicts.join(' | '));
}

    if (existingUser?.email !== dto.email) {
      const usernameConflict = await this.prisma.user.findFirst({
        where: { username: dto.username, email: { not: dto.email }, emailVerified: true },
      });
      if (usernameConflict) throw new ConflictException('Username already taken by verified user');
    }

    if (existingUser?.username !== dto.username) {
      const emailConflict = await this.prisma.user.findFirst({
        where: { email: dto.email, username: { not: dto.username }, emailVerified: true },
      });
      if (emailConflict) throw new ConflictException('Email already registered by verified user');
    }

    if (existingUser?.phoneNumber !== dto.phoneNumber) {
      const phoneConflict = await this.prisma.user.findFirst({
        where: { phoneNumber: dto.phoneNumber, emailVerified: true },
      });
      if (phoneConflict) throw new ConflictException('Phone number already registered by verified user');
    }

    const hashedPassword = await this.cryptoService.hashPassword(dto.password);
    const emailVerificationCode = this.cryptoService.generateSecureRandomNumber(100000, 999999).toString();
    const emailVerificationToken = await this.cryptoService.hashPassword(emailVerificationCode);
    const emailVerificationExpires = new Date(Date.now() + 10 * 60 * 1000);

    let userId = '';
    let isUpdate = false;
    let needsNewVerification = false;

    if (existingUser && !existingUser.emailVerified) {
      isUpdate = true;
      const dataChanged = this.hasUserDataChanged(existingUser, dto);
      const passwordChanged = await this.hasPasswordChanged(existingUser.accounts[0], dto.password);
      // Always rotate the email verification code for unverified accounts on register.
      needsNewVerification = true;

      await this.prisma.$transaction(async (tx) => {
        const updateData: any = { updatedAt: new Date() };
        if (existingUser.email !== dto.email) updateData.email = dto.email;
        if (existingUser.username !== dto.username) updateData.username = dto.username;
        if (existingUser.firstName !== dto.firstName) updateData.firstName = dto.firstName;
        if (existingUser.lastName !== dto.lastName) updateData.lastName = dto.lastName;
        updateData.emailVerificationToken = emailVerificationToken;
        updateData.emailVerificationExpires = emailVerificationExpires;
        await tx.user.update({ where: { id: existingUser.id }, data: updateData });

        if (passwordChanged) {
          const acc = existingUser.accounts[0];
          if (acc) {
            await tx.account.update({
              where: { id: acc.id },
              data: { accessToken: hashedPassword, updatedAt: new Date() },
            });
          } else {
            await tx.account.create({
              data: {
                userId: existingUser.id,
                provider: 'LOCAL',
                providerAccountId: existingUser.id,
                accessToken: hashedPassword,
              },
            });
          }
        }
      });

      userId = existingUser.id;
      await this.auditService.log(
        'USER_REGISTER_UPDATE',
        null,
        'User',
        existingUser.id,
        {
          email: dto.email,
          username: dto.username,
          updated: true,
          dataChanged,
          passwordChanged,
          previousData: {
            email: existingUser.email,
            username: existingUser.username,
            firstName: existingUser.firstName,
            lastName: existingUser.lastName,
          },
        },
        ipAddress,
        userAgent,
      );
    } else {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: dto.email,
            username: dto.username,
            firstName: dto.firstName, 
            lastName: dto.lastName,
            phoneNumber: dto.phoneNumber,
            emailVerificationToken,
            emailVerificationExpires,
          },
        });
        userId = user.id;
        needsNewVerification = true;

        await this.auditService.log(
          'USER_REGISTER',
          null,
          'User',
          null,
          { email: dto.email, username: dto.username },
          ipAddress,
          userAgent,
        );

        await tx.account.create({
          data: {
            userId: user.id,
            provider: 'LOCAL',
            providerAccountId: user.id,
            accessToken: hashedPassword,
          },
        });
      });
    }

    await this.emailService.sendVerificationEmailCode(dto.email, emailVerificationCode, `${dto.firstName} ${dto.lastName}`);

    await this.auditService.log(
      'EMAIL_VERIFICATION_SENT',
      null,
      'User',
      userId,
      {
        email: dto.email,
        isUpdate,
        needsNewVerification,
        tokenExpires: (
          needsNewVerification ? emailVerificationExpires : existingUser?.emailVerificationExpires
        )?.toISOString(),
      },
      ipAddress,
      userAgent,
    );

    const message = isUpdate
      ? 'Verification code sent. Please check your email.'
      : 'Registration successful. Please check your email for the verification code.';

    return { message };
  }

async checkUsernameAvailability(username: string): Promise<UsernameCheckResponse> {
  const normalizedUsername = username.toLowerCase().trim();

  // Kullanıcı adı zaten var mı kontrol et
  const existingUser = await this.prisma.user.findUnique({
    where: { username: normalizedUsername },
    select: { id: true },
  });

  // Eğer yoksa müsait
  if (!existingUser) {
    return {
      available: true,
      username: normalizedUsername,
      message: 'Username is available',
    };
  }

  // Manuel öneriler üret
  const suggestions = this.generateUsernameSuggestions(normalizedUsername);

  // Veritabanında alınanları filtrele
  const taken = await this.prisma.user.findMany({
    where: { username: { in: suggestions } },
    select: { username: true },
  });
  const takenSet = new Set(taken.map((t) => t.username));
  const availableSuggestions = suggestions.filter((s) => !takenSet.has(s)).slice(0, 5);

  return {
    available: false,
    username: normalizedUsername,
    message: 'Username is already taken',
    suggestions: availableSuggestions.length
      ? availableSuggestions
      : suggestions.slice(0, 5),
  };
}

/**
 * Manuel olarak benzer kullanıcı adı önerileri üretir.
 */
private generateUsernameSuggestions(base: string): string[] {
  const suffixes = [
    '123',
    '_dev',
    '_01',
    'x',
    '_official',
    '_0',
    'pro',
    '_hub',
    '_js',
    '_io',
  ];

  const randomNumbers = Array.from({ length: 5 }, () =>
    Math.floor(Math.random() * 9999).toString(),
  );

  // Tekrarsız öneriler
  const suggestions = new Set<string>();

  // Basit varyasyonlar üret
  suffixes.forEach((s) => suggestions.add(`${base}${s}`));
  randomNumbers.forEach((n) => suggestions.add(`${base}${n}`));
  suggestions.add(`${base}_${base.length}`);
  suggestions.add(`${base.slice(0, 4)}_${Math.floor(Math.random() * 100)}`);

  return Array.from(suggestions).slice(0, 10);
}


  // ============= Helpers: device concurrency limit =============
  private async enforceDeviceLimitBySessions(
    tx: any,
    userId: string,
    keepDeviceId: string,
  ): Promise<{ allowed: string[]; evicted: string[] }> {
    const now = new Date();
    const sessions = await tx.userSession.findMany({
      where: { userId, isActive: true, expiresAt: { gt: now } },
      select: { deviceId: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const s of sessions) {
      if (!seen.has(s.deviceId)) {
        ordered.push(s.deviceId);
        seen.add(s.deviceId);
      }
    }

    const pref = [keepDeviceId, ...ordered.filter((id) => id !== keepDeviceId)];

    const allowed: string[] = [];
    for (const id of pref) {
      if (!allowed.includes(id)) {
        allowed.push(id);
        if (allowed.length === this.MAX_ACTIVE_DEVICES) break;
      }
    }

    const evicted = pref.filter((id) => !allowed.includes(id));

    if (evicted.length) {
      await tx.userSession.updateMany({
        where: { userId, deviceId: { in: evicted }, isActive: true },
        data: { isActive: false },
      });
      await tx.refreshToken.updateMany({
        where: { userId, deviceId: { in: evicted }, isRevoked: false },
        data: { isRevoked: true },
      });
      await tx.device.updateMany({ where: { id: { in: evicted } }, data: { isCurrentDevice: false } });
    }

    await tx.device.updateMany({ where: { id: { in: allowed } }, data: { isCurrentDevice: true } });

    return { allowed, evicted };
  }

  private async enforceDeviceLimitByTokens(
    tx: any,
    userId: string,
    keepDeviceId: string,
  ): Promise<{ allowed: string[]; evicted: string[] }> {
    const now = new Date();
    const tokens = await tx.refreshToken.findMany({
      where: { userId, isRevoked: false, deviceId: { not: null }, expiresAt: { gt: now } },
      select: { deviceId: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const t of tokens) {
      const id = t.deviceId!;
      if (!seen.has(id)) {
        ordered.push(id);
        seen.add(id);
      }
    }

    const pref = [keepDeviceId, ...ordered.filter((id) => id !== keepDeviceId)];

    const allowed: string[] = [];
    for (const id of pref) {
      if (!allowed.includes(id)) {
        allowed.push(id);
        if (allowed.length === this.MAX_ACTIVE_DEVICES) break;
      }
    }
    const evicted = pref.filter((id) => !allowed.includes(id));

    if (evicted.length) {
      await tx.refreshToken.updateMany({
        where: { userId, deviceId: { in: evicted }, isRevoked: false },
        data: { isRevoked: true },
      });
      await tx.userSession.updateMany({
        where: { userId, deviceId: { in: evicted }, isActive: true },
        data: { isActive: false },
      });
      await tx.device.updateMany({ where: { id: { in: evicted } }, data: { isCurrentDevice: false } });
    }

    await tx.device.updateMany({ where: { id: { in: allowed } }, data: { isCurrentDevice: true } });

    return { allowed, evicted };
  }

  // ============= LOGIN (race-safe, max 2 device) =============
 private async withRetry<T>(fn: () => Promise<T>, retries = 3, delayMs = 80): Promise<T> {
  try {
    return await fn();
  } catch (err: any) {
    const code = err?.code ?? err?.meta?.code;
    const retriable = code === 'P2002' || code === 'P2034' || code === 'P2028';
    if (retries > 0 && retriable) {
      const jitter = Math.floor(Math.random() * 40);
      await new Promise((r) => setTimeout(r, delayMs + jitter));
      return this.withRetry(fn, retries - 1, Math.min(delayMs * 2, 1000));
    }
    throw err;
  }
}

async login(dto: LoginDto, ipAddress: string, userAgent: string): Promise<AuthResponse | TwoFactorResponse> {
  const user = await this.prisma.user.findUnique({
    where: { email: dto.email },
    include: { accounts: { where: { provider: 'LOCAL' } } },
  });

  if (dto.isAdminPanel && user?.role === UserRole.USER) throw new UnauthorizedException('Invalid credentials');
  if (!dto.isAdminPanel && (user?.role === UserRole.ADMIN || user?.role === UserRole.SUPER_ADMIN))
    throw new UnauthorizedException('Invalid credentials');
  if (!user || user.accounts.length === 0) throw new UnauthorizedException('Invalid credentials');

  if (user.lockUntil && user.lockUntil > new Date()) {
    throw new BadRequestException(`Account locked until ${user.lockUntil.toLocaleString()}`);
  }

  const localAccount = user.accounts[0];

  const isPasswordValid = await this.cryptoService.comparePassword(dto.password, localAccount.accessToken!);
  if (!isPasswordValid) {
    await this.handleFailedLogin(user.id);
    throw new UnauthorizedException('Invalid credentials');
  }

  if (!user.emailVerified) {
    throw new UnauthorizedException('Please verify your email before logging in');
  }
  if (user.status !== UserStatus.ACTIVE) {
    throw new UnauthorizedException(`Account is ${user.status.toLowerCase()}`);
  }

  // 2FA işlemleri
  if (user.twoFactorEnabled) {
    if (!dto.twoFactorCode) {
      return { requiresTwoFactor: true, message: 'Two-factor authentication required' };
    }
    
    let isValidTwoFactor = false;
    let usedMethod = '';

    // Authenticator kontrolü
    if (user.twoFactorSecret) {
      isValidTwoFactor = this.cryptoService.verify2FAToken(dto.twoFactorCode, user.twoFactorSecret);
      if (isValidTwoFactor) usedMethod = 'authenticator';
    }

    // Email OTP kontrolü
    if (!isValidTwoFactor && user.twoFactorLoginCode && user.twoFactorLoginCodeExpired) {
      if (new Date() < user.twoFactorLoginCodeExpired && dto.twoFactorCode === user.twoFactorLoginCode) {
        isValidTwoFactor = true;
        usedMethod = 'email_otp';
        await this.prisma.user.update({
          where: { id: user.id },
          data: { twoFactorLoginCode: null, twoFactorLoginCodeExpired: null },
        });
      }
    }

    // Backup code kontrolü
    if (!isValidTwoFactor) {
      const backupCodes = user.twoFactorBackupCodes ? JSON.parse(user.twoFactorBackupCodes) : [];
      if (backupCodes.includes(dto.twoFactorCode)) {
        isValidTwoFactor = true;
        usedMethod = 'backup_code';
        const updated = backupCodes.filter((c: string) => c !== dto.twoFactorCode);
        await this.prisma.user.update({
          where: { id: user.id },
          data: { twoFactorBackupCodes: JSON.stringify(updated) },
        });
      }
    }

    if (!isValidTwoFactor) {
      await this.auditService.log(
        'USER_2FA_FAILED',
        user.id,
        'User',
        user.id,
        { attempted_code_length: dto.twoFactorCode?.length || 0, ip_address: dto.fingerprint.ipAddress },
        dto.fingerprint.ipAddress,
        userAgent,
      );
      throw new UnauthorizedException('Invalid two-factor code');
    }

    await this.auditService.log('USER_2FA_SUCCESS', user.id, 'User', user.id, { method: usedMethod }, dto.fingerprint.ipAddress, userAgent);
  }

  // Başarılı login - kullanıcıyı güncelle
  await this.prisma.user.update({
    where: { id: user.id },
    data: { 
      loginAttempts: 0, 
      lockUntil: null, 
      lastLoginAt: new Date(), 
      lastLoginIp: dto.fingerprint.ipAddress 
    },
  });

  // Device fingerprint ve konum bilgileri
  const fingerprintProfile = this.deviceService.generateFingerprint(
    dto.fingerprint,
    dto.fingerprint?.userAgent || userAgent,
    dto.fingerprint.ipAddress,
  );
  const fingerprintHash = fingerprintProfile.hash;
  
  const deviceInfo = this.deviceService.parseUserAgent(userAgent);
  const locationInfo = await this.deviceService.getLocationInfo(dto.fingerprint.ipAddress);

  const {
    device,
    session,
    newRefreshToken,
    evictedDeviceIds,
    locationChanged,
    previousLocationSnapshot,
  } = await this.withRetry(async () => {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`);

      const now = new Date();

      // Bu cihaz zaten kayıtlı mı?
      const existingDevice = await tx.device.findUnique({
        where: { userId_fingerprintHash: { userId: user.id, fingerprintHash } },
        select: {
          id: true,
          location: true,
          locationInfo: true,
          lastLocationInfo: true,
        },
      });
      const previousLocationSnapshot: DeviceLocationSnapshot | null = existingDevice
        ? {
            location: existingDevice.location,
            locationInfo: existingDevice.locationInfo,
            lastLocationInfo: existingDevice.lastLocationInfo,
          }
        : null;
      const locationChanged = this.deviceService.hasLocationChanged(previousLocationSnapshot, locationInfo);

      // Aktif cihaz sayısını kontrol et
      const activeSessions = await tx.userSession.findMany({
        where: { userId: user.id, isActive: true, expiresAt: { gt: now } },
        select: { deviceId: true },
      });
      const activeDeviceCount = new Set(activeSessions.map(s => s.deviceId)).size;

      // Yeni cihaz ve limit doluysa reddet
      if (!existingDevice && activeDeviceCount >= this.MAX_ACTIVE_DEVICES) {
        throw new UnauthorizedException('Maximum active devices reached');
      }

      // Device'ı upsert et
      const fingerprintPayload = JSON.stringify({
        version: fingerprintProfile.version,
        hash: fingerprintProfile.hash,
        uniquenessScore: fingerprintProfile.uniquenessScore,
        normalized: fingerprintProfile.normalized,
        signals: fingerprintProfile.signals,
      });

      const upserted = await tx.device.upsert({
        where: { userId_fingerprintHash: { userId: user.id, fingerprintHash } },
        create: {
          userId: user.id,
          fingerprintHash,
          fingerprintVersion: fingerprintProfile.version,
          fingerprintUniqueness: fingerprintProfile.uniquenessScore,
          name: dto.deviceName ?? this.deviceService.generateSpecificDeviceName(
            { os: deviceInfo.os, browser: deviceInfo.browser }, 
            userAgent
          ),
          type: deviceInfo.type,
          status: 'ACTIVE',
          trustLevel: 'UNVERIFIED',
          userAgent: dto.fingerprint?.userAgent || userAgent,
          ipAddress:dto.fingerprint.ipAddress,
          location: this.deviceService.formatLocation(locationInfo),
          locationInfo: JSON.stringify(locationInfo),
          lastLocationInfo: JSON.stringify(locationInfo),
          fingerprint: fingerprintPayload,
          os: deviceInfo.os,
          browser: deviceInfo.browser,
          isCurrentDevice: true,
          lastSeenAt: now,
          loginCount: 1,
          firstSeenAt: now,
        },
        update: {
          lastSeenAt: now,
          isCurrentDevice: true,
          ipAddress:dto.fingerprint.ipAddress,
          userAgent: dto.fingerprint?.userAgent || userAgent,
          location: this.deviceService.formatLocation(locationInfo),
          locationInfo: JSON.stringify(locationInfo),
          lastLocationInfo:
            previousLocationSnapshot?.locationInfo ??
            previousLocationSnapshot?.lastLocationInfo ??
            JSON.stringify(locationInfo),
          fingerprintVersion: fingerprintProfile.version,
          fingerprintUniqueness: fingerprintProfile.uniquenessScore,
          fingerprint: fingerprintPayload,
          loginCount: { increment: 1 },
        },
        include: { user: { select: { email: true, firstName: true, lastName: true } } },
      });

      // Eski session'ları ve token'ları iptal et
      await tx.userSession.updateMany({
        where: { userId: user.id, deviceId: upserted.id, isActive: true },
        data: { isActive: false },
      });

      await tx.refreshToken.updateMany({
        where: { userId: user.id, deviceId: upserted.id, isRevoked: false },
        data: { isRevoked: true },
      });

      // Yeni session oluştur
      const sessionToken = this.cryptoService.generateRandomToken();
      const sessionExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const session = await tx.userSession.create({
        data: {
          userId: user.id,
          deviceId: upserted.id,
          sessionToken,
          expiresAt: sessionExpiresAt,
          ipAddress:dto.fingerprint.ipAddress,
          userAgent,
          isActive: true,
        },
      });

      // Yeni refresh token oluştur
      const newRefreshToken = this.cryptoService.generateRandomToken();
      const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          deviceId: upserted.id,
          token: newRefreshToken,
          expiresAt: refreshExpires,
          isRevoked: false,
          ipAddress:dto.fingerprint.ipAddress,
        },
      });

      // Device limit kontrolü
      const { evicted } = await this.enforceDeviceLimitBySessions(tx, user.id, upserted.id);

      return {
        device: upserted,
        session,
        newRefreshToken,
        evictedDeviceIds: evicted,
        locationChanged,
        previousLocationSnapshot,
      };
    }, { maxWait: 10_000, timeout: 20_000 });
  });

  // Notification ve location kontrolü
  try {
    if (device.loginCount === 1 && device.trustLevel === 'UNVERIFIED') {
      await this.deviceService.sendNewDeviceNotification(device);
    }

    if (locationChanged) {
      await this.deviceService.handleLocationChange(device, previousLocationSnapshot, locationInfo, dto.fingerprint.ipAddress);
    }
  } catch (error) {
    console.error('Notification/location handling failed:', error);
  }

  // Token'ları oluştur
  const tokens = await this.generateTokensWithKnownRefresh(user.id, device.id, user.role, newRefreshToken);

  // Audit log
  if (evictedDeviceIds?.length) {
    await this.auditService.log(
      'DEVICE_CONCURRENCY_LIMIT_ENFORCED',
      user.id,
      'Device',
      null,
      { maxAllowed: this.MAX_ACTIVE_DEVICES, evictedDeviceIds },
      dto.fingerprint.ipAddress,
      userAgent,
    );
  }

  await this.auditService.log(
    'USER_LOGIN_SUCCESS',
    user.id,
    'User',
    user.id,
    {
      device_name: device.name,
      device_type: device.type,
      device_id: device.id,
      two_factor_used: user.twoFactorEnabled,
      browser: this.extractBrowserInfo(userAgent),
    },
    dto.fingerprint.ipAddress,
    userAgent,
  );

  return {
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
    },
    tokens,
    device: { id: device.id, name: device.name, type: device.type },
  };
}

// Helper method for browser info extraction
private extractBrowserInfo(userAgent: string): string {
  const deviceInfo = this.deviceService.parseUserAgent(userAgent);
  return `${deviceInfo.browser} on ${deviceInfo.os}`;
}

  //   private extractBrowserInfo(userAgent?: string): string {
  //   if (!userAgent) return 'Unknown';
  //   const ua = userAgent.toLowerCase();
  //   if (ua.includes('edg/')) return 'Edge';
  //   if (ua.includes('opr/') || ua.includes('opera')) return 'Opera';
  //   if (ua.includes('chrome')) return 'Chrome';
  //   if (ua.includes('firefox')) return 'Firefox';
  //   if (ua.includes('safari') && !ua.includes('chrome')) return 'Safari';
  //   return 'Other';
  // }

  // ============= OTP & Backup Codes =============
  async sendEmailOTP(email: string): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.twoFactorEnabled) return { message: 'If 2FA is enabled for this email, OTP has been sent' };
    if (!user.emailVerified) throw new BadRequestException('Email must be verified to use 2FA');

    const otpCode = this.cryptoService.generateSecureRandomNumber(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { twoFactorLoginCode: otpCode, twoFactorLoginCodeExpired: expiresAt },
    });

    await this.emailService.sendTwoFactorCode(user.email, `${user.firstName} ${user.lastName}`, otpCode);
    await this.auditService.log('USER_OTP_SENT', user.id, 'User', user.id, { method: 'email' });
    return { message: 'If 2FA is enabled for this email, OTP has been sent' };
  }

  async getBackupCodes(userId: string): Promise<BackupCodesResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, twoFactorEnabled: true, twoFactorBackupCodes: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.twoFactorEnabled) throw new BadRequestException('Two-factor authentication is not enabled');

    const backupCodes = user.twoFactorBackupCodes ? JSON.parse(user.twoFactorBackupCodes) : [];
    await this.auditService.log('USER_BACKUP_CODES_VIEWED', userId, 'User', userId, { codes_count: backupCodes.length });
    return { backupCodes, totalCodes: backupCodes.length, message: backupCodes.length ? 'Backup codes retrieved successfully' : 'No backup codes found' };
  }

  async regenerateBackupCodes(
    userId: string,
    password: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<RegenerateBackupCodesResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.twoFactorEnabled) throw new BadRequestException('Two-factor authentication is not enabled');

    if (user.accounts.length > 0) {
      const acc = user.accounts[0];
      const ok = await this.cryptoService.comparePassword(password, acc.accessToken!);
      if (!ok) {
        await this.auditService.log(
          'USER_BACKUP_CODES_REGENERATE_FAILED',
          userId,
          'User',
          userId,
          { reason: 'invalid_password' },
          ipAddress,
          userAgent,
        );
        throw new UnauthorizedException('Invalid password');
      }
    }

    const current = user.twoFactorBackupCodes ? JSON.parse(user.twoFactorBackupCodes) : [];
    const previousCodesCount = current.length;

    const newBackupCodes = this.cryptoService.generateBackupCodes(8);
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorBackupCodes: JSON.stringify(newBackupCodes) },
    });

    await this.auditService.log(
      'USER_BACKUP_CODES_REGENERATED',
      userId,
      'User',
      userId,
      { previous_codes_count: previousCodesCount, new_codes_count: newBackupCodes.length, regenerated_at: new Date().toISOString() },
      ipAddress,
      userAgent,
    );

    return {
      backupCodes: newBackupCodes,
      message: 'Backup codes regenerated successfully. Please save these codes in a secure location.',
      previousCodesCount,
    };
  }

  // ============= PASSWORD RESET =============
  async forgotPassword(dto: ForgotPasswordDto): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });
    if (!user || user.accounts.length === 0) {
      return { message: 'If the email exists, a reset link has been sent' };
    }

    const resetToken = this.cryptoService.generateRandomToken();
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordResetToken: resetToken, passwordResetExpires: resetExpires },
    });

    await this.emailService.sendPasswordResetEmail(user.email, resetToken, `${user.firstName} ${user.lastName}`);
    return { message: 'If the email exists, a reset link has been sent' };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponse> {
    const user = await this.prisma.user.findFirst({
      where: { passwordResetToken: dto.token, passwordResetExpires: { gt: new Date() } },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });
    if (!user || user.accounts.length === 0) throw new BadRequestException('Invalid or expired reset token');

    const localAcc = user.accounts[0];
    const hashedPassword = await this.cryptoService.hashPassword(dto.password);

    await this.prisma.$transaction([
      this.prisma.account.update({ where: { id: localAcc.id }, data: { accessToken: hashedPassword } }),
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordResetToken: null, passwordResetExpires: null, loginAttempts: 0, lockUntil: null },
      }),
      this.prisma.refreshToken.updateMany({ where: { userId: user.id }, data: { isRevoked: true } }),
    ]);

    await this.auditService.log('USER_PASSWORD_RESET', user.id, 'User', user.id, null);
    return { message: 'Password reset successfully' };
  }

  // ============= EMAIL VERIFICATION =============
  async verifyEmail(email: string, code: string): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new BadRequestException('Invalid or expired verification code');
    if (user.emailVerified) return { message: 'Email already verified' };
    if (!user.emailVerificationToken || !user.emailVerificationExpires) {
      throw new BadRequestException('Invalid or expired verification code');
    }
    if (user.emailVerificationExpires <= new Date()) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    const ok = await this.cryptoService.comparePassword(code, user.emailVerificationToken);
    if (!ok) throw new BadRequestException('Invalid or expired verification code');

    await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, emailVerificationToken: null, emailVerificationExpires: null, status: UserStatus.ACTIVE },
    });
    await this.auditService.log('USER_EMAIL_VERIFIED', user.id, 'User', user.id, null);
    return { message: 'Email verified successfully' };
  }

  // ============= 2FA MANAGEMENT =============
  async enable2FA(userId: string): Promise<Enable2FAResponse> {
    const secret = this.cryptoService.generate2FASecret();
    const backupCodes = this.cryptoService.generateBackupCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: secret, twoFactorBackupCodes: JSON.stringify(backupCodes) },
    });
    const qrCode = await this.cryptoService.generate2FAQRCode(secret, userId);
    await this.auditService.log('USER_ENABLE_2FA', userId, 'User', userId, null);
    return { secret, qrCode, backupCodes, message: 'Scan QR code and verify with authenticator app to enable 2FA' };
  }

  async verify2FA(userId: string, token: string): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.twoFactorSecret) throw new BadRequestException('2FA setup not found');

    const ok = this.cryptoService.verify2FAToken(token, user.twoFactorSecret);
    if (!ok) throw new UnauthorizedException('Invalid 2FA code');

    await this.prisma.user.update({ where: { id: userId }, data: { twoFactorEnabled: true } });
    return { message: '2FA enabled successfully' };
  }

  async disable2FA(userId: string, password: string): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });
    if (!user) throw new NotFoundException('User not found');

    if (user.accounts.length > 0) {
      const acc = user.accounts[0];
      const ok = await this.cryptoService.comparePassword(password, acc.accessToken!);
      if (!ok) throw new UnauthorizedException('Invalid password');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorBackupCodes: null },
    });
    return { message: '2FA disabled successfully' };
  }

  // ============= TOKEN MANAGEMENT (race-safe, max 2 device) =============
  async refreshTokens(refreshToken: string): Promise<TokenResponse> {
    const { newToken, deviceId, role, userId, evicted } = await this.withRetry(async () => {
      return this.prisma.$transaction(async (tx) => {
        const token = await tx.refreshToken.findUnique({ where: { token: refreshToken }, include: { user: true, device: true } });
        if (!token || token.isRevoked || token.expiresAt < new Date()) throw new UnauthorizedException('Invalid refresh token');

        if (token.user.status !== UserStatus.ACTIVE) throw new UnauthorizedException('Account is not active');

        await tx.$executeRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${token.userId}))`
        );

        await tx.refreshToken.update({ where: { id: token.id }, data: { isRevoked: true } });

        if (token.deviceId) {
          await tx.refreshToken.updateMany({
            where: { userId: token.userId, deviceId: token.deviceId, isRevoked: false },
            data: { isRevoked: true },
          });
        }

        const newToken = this.cryptoService.generateRandomToken();
        const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        await tx.refreshToken.create({
          data: {
            userId: token.userId,
            deviceId: token.deviceId ?? undefined,
            token: newToken,
            expiresAt: refreshExpires,
            isRevoked: false,
          },
        });

        let evicted: string[] = [];
        if (token.deviceId) {
          ({ evicted } = await this.enforceDeviceLimitByTokens(tx, token.userId, token.deviceId));
        }

        return { newToken, deviceId: token.deviceId!, role: token.user.role, userId: token.userId, evicted };
      });
    });

    if (evicted?.length) {
      await this.auditService.log(
        'DEVICE_CONCURRENCY_LIMIT_ENFORCED',
        userId,
        'Device',
        null,
        { maxAllowed: this.MAX_ACTIVE_DEVICES, evictedDeviceIds: evicted, via: 'refresh' },
      );
    }

    const payload = { userId, deviceId, role };
    const accessToken = this.jwtService.sign(payload, { expiresIn: '15m' });
    return { accessToken, refreshToken: newToken, expiresIn: 900 };
  }

  // ============= LOGOUT =============
  async logout(userId: string, sessionToken?: string): Promise<MessageResponse> {
    await this.prisma.$transaction([
      this.prisma.userSession.updateMany({
        where: { userId, ...(sessionToken && { sessionToken }) },
        data: { isActive: false },
      }),
      this.prisma.refreshToken.updateMany({ where: { userId }, data: { isRevoked: true } }),
    ]);
    return { message: 'Logged out successfully' };
  }

  // ============= PRIVATE HELPERS =============
  private async handleFailedLogin(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) return;

    const newLoginAttempts = user.loginAttempts + 1;
    const maxAttempts = 5;

    const updateData: any = { loginAttempts: newLoginAttempts };
    if (newLoginAttempts >= maxAttempts) {
      updateData.lockUntil = new Date(Date.now() + 30 * 60 * 1000);
    }

    await this.prisma.user.update({ where: { id: userId }, data: updateData });
  }

  private async generateTokensWithKnownRefresh(
    userId: string,
    deviceId: string,
    role: UserRole,
    refreshToken: string,
  ): Promise<TokenResponse> {
    const payload = { userId, deviceId, role };
    const accessToken = this.jwtService.sign(payload, { expiresIn: '15m' });
    return { accessToken, refreshToken, expiresIn: 900 };
  }

  // ============= PROFILE UPDATES =============
  async updateName(
    userId: string,
    firstName: string,
    lastName: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    await this.prisma.user.update({
      where: { id: userId },
      data: { firstName, lastName, updatedAt: new Date() },
    });

    await this.auditService.log(
      'USER_NAME_UPDATED',
      userId,
      'User',
      userId,
      { before: { firstName: user.firstName, lastName: user.lastName }, after: { firstName, lastName } },
      ipAddress,
      userAgent,
    );

    return { message: 'Name updated successfully' };
  }

  async updateUsername(
    userId: string,
    username: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const conflict = await this.prisma.user.findFirst({
      where: { username, id: { not: userId }, emailVerified: true },
    });
    if (conflict) throw new ConflictException('Username already taken');

    await this.prisma.user.update({
      where: { id: userId },
      data: { username, updatedAt: new Date() },
    });

    await this.auditService.log(
      'USER_USERNAME_UPDATED',
      userId,
      'User',
      userId,
      { before: { username: user.username }, after: { username } },
      ipAddress,
      userAgent,
    );

    return { message: 'Username updated successfully' };
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
    twoFactorCode?: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<MessageResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: { where: { provider: 'LOCAL' } } },
    });
    if (!user || user.accounts.length === 0) throw new NotFoundException('User not found');

    const localAcc = user.accounts[0];
    const ok = await this.cryptoService.comparePassword(oldPassword, localAcc.accessToken!);
    if (!ok) throw new UnauthorizedException('Invalid current password');

    if (user.twoFactorEnabled) {
      if (!twoFactorCode) {
        return { message: '2FA_REQUIRED' };
      }

      let isValid = false;

      if (user.twoFactorSecret) {
        isValid = this.cryptoService.verify2FAToken(twoFactorCode, user.twoFactorSecret);
      }

      if (!isValid && user.twoFactorBackupCodes) {
        const codes = JSON.parse(user.twoFactorBackupCodes);
        if (codes.includes(twoFactorCode)) {
          isValid = true;
          const updatedCodes = codes.filter((c: string) => c !== twoFactorCode);
          await this.prisma.user.update({
            where: { id: userId },
            data: { twoFactorBackupCodes: JSON.stringify(updatedCodes) },
          });
        }
      }

      if (!isValid) {
        throw new UnauthorizedException('Invalid two-factor code');
      }
    }

    const hashedPassword = await this.cryptoService.hashPassword(newPassword);

    await this.prisma.$transaction([
      this.prisma.account.update({
        where: { id: localAcc.id },
        data: { accessToken: hashedPassword, updatedAt: new Date() },
      }),
      this.prisma.refreshToken.updateMany({ where: { userId }, data: { isRevoked: true } }),
    ]);

    await this.auditService.log(
      'USER_PASSWORD_CHANGED',
      userId,
      'User',
      userId,
      { byUser: true },
      ipAddress,
      userAgent,
    );

    return { message: 'Password changed successfully' };
  }

  // ============= VISIBILITY =============
  async listActiveLogins(userId: string) {
    const now = new Date();
    const sessions = await this.prisma.userSession.findMany({
      where: { userId, isActive: true, expiresAt: { gt: now } },
      select: { deviceId: true },
    });
    const counts = sessions.reduce<Record<string, number>>((m, s) => {
      m[s.deviceId] = (m[s.deviceId] ?? 0) + 1;
      return m;
    }, {});
    const devices = await this.prisma.device.findMany({
      where: { userId, id: { in: Object.keys(counts) } },
      select: { id: true, name: true, type: true, lastSeenAt: true, isCurrentDevice: true, ipAddress: true, location: true },
      orderBy: { lastSeenAt: 'desc' },
    });
    return devices.map((d) => ({ ...d, activeSessions: counts[d.id] }));
  }

  async recentDeviceLimitEvents(userId: string, limit = 10) {
    const logs = await this.prisma.auditLog.findMany({
      where: { userId, action: 'DEVICE_CONCURRENCY_LIMIT_ENFORCED' },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return logs;
  }
}
