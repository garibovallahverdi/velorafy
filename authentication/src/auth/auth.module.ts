import { Module } from '@nestjs/common';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';

import { PrismaModule } from '../prisma/prisma.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { CryptoService } from './services/crypto.service';
import { DeviceService } from './services/device.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { EmailService } from '@/email/email.service';
import { AuditService } from './services/audit.service';
import { AiModule } from '@/ai/ai.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { SessionCleanupService } from './session-cleanup.service';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AiModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const expiresIn = configService.get<string>(
          'JWT_EXPIRES_IN',
          '15m',
        ) as JwtSignOptions['expiresIn'];

        return {
          secret: configService.get<string>('JWT_SECRET'),
          signOptions: { expiresIn },
        };
      },
    }),
  ],
  controllers: [
    AuthController, 
    // AccountController
  ],
  providers: [
    AuthService,
    SessionCleanupService,
    AuditService,
    CryptoService,
    DeviceService,
    EmailService,
    JwtStrategy,
    AccountService,
  ],
  exports: [
    AuthService,
    CryptoService,
    AuditService,
    DeviceService,
    JwtModule,
    PassportModule,
    AccountService,
  ],
})
export class AuthModule {}
