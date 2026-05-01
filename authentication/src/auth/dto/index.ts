import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsString, MinLength, MaxLength, IsOptional, IsEnum, IsBoolean, IsNotEmpty, Matches, ValidateNested, IsNumber, IsObject } from 'class-validator';
import { AccountProvider, UserRole } from '@prisma/client';
import { Type } from 'class-transformer';

export * from './device.dto';

// ============= REGISTRATION & LOGIN =============

export class RegisterDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'johndoe', minLength: 3, maxLength: 30 })
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  username: string;

  @ApiProperty({ example: 'John', minLength: 2, maxLength: 50 })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  firstName: string;

  @ApiProperty({ example: 'Doe', minLength: 2, maxLength: 50 })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  lastName: string;

  @ApiProperty({ example: 'SecurePassword123!', minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  password: string;

  @ApiPropertyOptional({ example: '+1 (123) 456-7890', description: 'User phone number, e.g. +1 (123) 456-7890 LLC' })
  @IsString()
  @MaxLength(120)
  phoneNumber: string;
}

// export class LoginDto {
//   @ApiProperty({ example: 'john.doe@example.com' })
//   @IsEmail()
//   email: string;

//   @ApiProperty({ example: 'SecurePassword123!' })
//   @IsString()
//   password: string;

//   @ApiPropertyOptional({ example: '123456', description: '2FA code if enabled' })
//   @IsOptional()
//   @IsString()
//   twoFactorCode?: string;

//   @ApiPropertyOptional({ example: 'iPhone 14', description: 'Device name for tracking' })
//   @IsOptional()
//   @IsString()
//   deviceName?: string;

//   @ApiPropertyOptional({ example: true, description: 'Is login from admin panel?' })
//   @IsBoolean()
//   isAdminPanel: boolean;

//   fingerprint:any
// }

// ============= PASSWORD MANAGEMENT =============


class ScreenDto {
  @ApiPropertyOptional({ example: 1920, description: 'Screen width in pixels' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  width?: number;

  @ApiPropertyOptional({ example: 1080, description: 'Screen height in pixels' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  height?: number;

  @ApiPropertyOptional({ example: 24, description: 'Color depth in bits' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  colorDepth?: number;

  @ApiPropertyOptional({ example: 2, description: 'Device pixel ratio' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  pixelRatio?: number;
}

export class DeviceFingerprintDto {
  @ApiProperty({
    example: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1',
    description: 'Full user agent string'
  })
  @IsString()
  userAgent: string;

  @ApiPropertyOptional({
    type: ScreenDto,
    description: 'Screen information and dimensions'
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScreenDto)
  screen?: ScreenDto;

  @ApiPropertyOptional({
    example: 'Europe/Istanbul',
    description: 'User timezone'
  })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({
    example: 'en-US',
    description: 'Browser language'
  })
  @IsOptional()
  @IsString()
  language?: string;

  @ApiPropertyOptional({
    example: ['en-US', 'tr-TR'],
    description: 'Preferred languages',
    type: [String]
  })
  @IsOptional()
  @IsString({ each: true })
  languages?: string[];

  @ApiPropertyOptional({
    example: 'Win32',
    description: 'Platform information'
  })
  @IsOptional()
  @IsString()
  platform?: string;

  @ApiPropertyOptional({
    example: 'Apple',
    description: 'Device vendor/manufacturer'
  })
  @IsOptional()
  @IsString()
  vendor?: string;

  @ApiPropertyOptional({
    example: 'MacBookPro18,3',
    description: 'Device product identifier'
  })
  @IsOptional()
  @IsString()
  product?: string;

  @ApiPropertyOptional({
    example: 8,
    description: 'Number of logical processor cores'
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  hardwareConcurrency?: number;

  @ApiPropertyOptional({
    example: 8,
    description: 'Approximate device memory in GB'
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  deviceMemory?: number;

  @ApiPropertyOptional({
    example: 5,
    description: 'Maximum touch points supported by the device'
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  maxTouchPoints?: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Whether cookies are enabled'
  })
  @IsOptional()
  @IsBoolean()
  cookieEnabled?: boolean;

  @ApiPropertyOptional({
    example: '1',
    description: 'Do Not Track setting (1, 0, or unspecified)'
  })
  @IsOptional()
  @IsString()
  doNotTrack?: string;

  @ApiPropertyOptional({
    description: 'Persistent storage capabilities',
    required: false,
    type: Object
  })
  @IsOptional()
  @IsObject()
  storage?: Record<string, any>;

  @ApiPropertyOptional({
    example: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAA...',
    description: 'Canvas fingerprint data URL',
    required: false
  })
  @IsOptional()
  @IsString()
  canvas?: string;

  @ApiPropertyOptional({
    example: 'Google Inc. (Apple)~Apple M1|ANGLE (Apple, Apple M1, OpenGL 4.1)',
    description: 'WebGL renderer information',
    required: false
  })
  @IsOptional()
  @IsString()
  webgl?: string;

  @ApiPropertyOptional({
    example: '48000',
    description: 'Audio context sample rate',
    required: false
  })
  @IsOptional()
  @IsString()
  audio?: string;

  @ApiPropertyOptional({
    example: ['Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer'],
    description: 'List of browser plugins',
    required: false,
    type: [String]
  })
  @IsOptional()
  @IsString({ each: true })
  plugins?: string[];

  @ApiPropertyOptional({
    example: ['Arial', 'Times New Roman', 'Verdana'],
    description: 'List of available fonts',
    required: false,
    type: [String]
  })
  @IsOptional()
  @IsString({ each: true })
  fonts?: string[];

  @ApiPropertyOptional({
    example: '2',
    description: 'Device pixel ratio',
    required: false
  })
  @IsOptional()
  @IsString()
  pixelRatio?: string;

  @ApiPropertyOptional({
    example: '127.0.0.0.1',
    description: 'IP address of the device',
    required: false
  })
  @IsOptional()
  @IsString()
  ipAddress?: string;
}



export class LoginDto {
  @ApiProperty({ example: 'info@example.com'})
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'SecurePassword123!'})
  @IsString()
  password: string;

  @ApiPropertyOptional({ example: '123456', description: '2FA code if enabled' })
  @IsOptional()
  @IsString()
  twoFactorCode?: string;

  @ApiPropertyOptional({ example: 'iPhone 14', description: 'Device name for tracking' })
  @IsOptional()
  @IsString()
  deviceName?: string;

  @ApiPropertyOptional({ example: true, description: 'Is login from admin panel?' })
  @IsOptional()
  @IsBoolean()
  isAdminPanel?: boolean;

  @ApiPropertyOptional({ description: 'Device fingerprint data' })
  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceFingerprintDto)
  fingerprint?: DeviceFingerprintDto;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: 'reset-token-here' })
  @IsString()
  token: string;

  @ApiProperty({ example: 'NewSecurePassword123!', minLength: 8 })
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  password: string;
}

// ============= EMAIL VERIFICATION =============

export class VerifyEmailDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '123456', description: '6-digit email verification code' })
  @IsString()
  @MinLength(6)
  @MaxLength(6)
  @Matches(/^\d{6}$/, { message: 'Code must be a 6-digit number' })
  code: string;
}

export class ResendVerificationDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;
}

// ============= 2FA MANAGEMENT =============

export class Verify2FADto {
  @ApiProperty({ example: '123456', description: '6-digit TOTP code' })
  @IsString()
  @MinLength(6)
  @MaxLength(6)
  token: string;
}

export class Disable2FADto {
  @ApiProperty({ example: 'YourPassword123!' })
  @IsString()
  password: string;
}

// ============= TOKEN MANAGEMENT =============

export class RefreshTokenDto {
  @ApiProperty({ example: 'refresh-token-here' })
  @IsString()
  refreshToken: string;
}

// ============= DEVICE MANAGEMENT =============

export class RemoveDeviceDto {
  @ApiProperty({ example: 'device-id-here' })
  @IsString()
  deviceId: string;
}

// ============= SESSION MANAGEMENT =============

export class RevokeSessionDto {
  @ApiProperty({ example: 'session-id-here' })
  @IsString()
  sessionId: string;
}

// ============= RESPONSE INTERFACES =============

export class AuthResponse {
  user: {
    id: string;
    email: string;
    username: string;
    firstName: string;
    lastName: string;
    role: UserRole;
  };
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  };
  device: {
    id: string;
    name: string;
    type: string;
  };
}

export class TwoFactorResponse {
  requiresTwoFactor: boolean;
  message: string;
}

export class MessageResponse {
  message: string;
}

export class TokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export class Enable2FAResponse {
  secret: string;
  qrCode: string;
  backupCodes: string[];
  message: string;
}

export class DeviceInfo {
  id: string;
  deviceId: string;
  name: string;
  type: string;
  status: string;
  userAgent?: string;
  ipAddress?: string;
  location?: string;
  lastSeenAt: Date;
  isCurrentDevice: boolean;
  sessions: {
    id: string;
    expiresAt: Date;
    createdAt: Date;
  }[];
}

export class SessionInfo {
  id: string;
  sessionToken: string;
  expiresAt: Date;
  ipAddress?: string;
  userAgent?: string;
  isActive: boolean;
  device: {
    id: string;
    name: string;
    type: string;
    lastSeenAt: Date;
  };
  createdAt: Date;
}

export class AccountInfo {
  id: string;
  provider: AccountProvider;
  createdAt: Date;
}


export class LinkAccountDto {
  @ApiProperty({ example: 'google-user-id-123' })
  @IsString()
  providerAccountId: string;

  @ApiPropertyOptional({ example: 'oauth-access-token' })
  @IsOptional()
  @IsString()
  accessToken?: string;

  @ApiPropertyOptional({ example: 'oauth-refresh-token' })
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  expiresAt?: Date;
}

export class RegenerateBackupCodesDto {
  @ApiProperty({
    description: 'User current password for verification',
    example: 'mySecurePassword123',
    minLength: 1
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  password: string;
}

export class BackupCodesResponse {
  @ApiProperty({
    description: 'Array of backup codes',
    example: ['abcd-1234', 'efgh-5678'],
    type: [String]
  })
  backupCodes: string[];

  @ApiProperty({
    description: 'Total number of backup codes',
    example: 8
  })
  totalCodes: number;

  @ApiProperty({
    description: 'Response message',
    example: 'Backup codes retrieved successfully'
  })
  message: string;
}

export class RegenerateBackupCodesResponse {
  @ApiProperty({
    description: 'Array of new backup codes',
    example: ['abcd-1234', 'efgh-5678'],
    type: [String]
  })
  backupCodes: string[];

  @ApiProperty({
    description: 'Response message',
    example: 'Backup codes regenerated successfully'
  })
  message: string;

  @ApiProperty({
    description: 'Number of previous codes that were invalidated',
    example: 5
  })
  previousCodesCount: number;
}



export class CheckUsernameDto {
  @ApiProperty({
    description: 'Username to check availability',
    example: 'johndoe',
    minLength: 3,
    maxLength: 30
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(30)
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message: 'Username can only contain letters, numbers, underscores and hyphens'
  })
  username: string;
}

export class UsernameCheckResponse {
  @ApiProperty({
    description: 'Whether username is available',
    example: false
  })
  available: boolean;

  @ApiProperty({
    description: 'The checked username',
    example: 'johndoe'
  })
  username: string;

  @ApiProperty({
    description: 'Response message',
    example: 'Username is already taken'
  })
  message: string;

  @ApiProperty({
    description: 'Alternative username suggestions (if not available)',
    example: ['johndoe123', 'johndoe2024', 'john_doe', 'johndoe_admin', 'johndoe_user'],
    required: false,
    type: [String]
  })
  suggestions?: string[];
}



export class UpdateNameDto {
  @ApiProperty({ example: "John", description: "User first name" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  firstName: string;

  @ApiProperty({ example: "Doe", description: "User last name" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  lastName: string;
}


export class UpdateUsernameDto {
  @ApiProperty({ example: "johndoe", description: "Unique username" })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(30)
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message: "Username can only contain letters, numbers, underscores and hyphens",
  })
  username: string;
}



export class ChangePasswordDto {
  @ApiProperty({ example: "OldPass123!", description: "Current password" })
  @IsString()
  @IsNotEmpty()
  oldPassword: string;

  @ApiProperty({ example: "NewPass456!", description: "New password" })
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  @MaxLength(100)
  newPassword: string;

  @ApiPropertyOptional({ example: "123456", description: "2FA code if enabled" })
  @IsOptional()
  @IsString()
  twoFactorCode?: string;
}
