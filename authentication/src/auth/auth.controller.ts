import { 
  Controller, 
  Post, 
  Get, 
  Body, 
  Param, 
  Req, 
  UseGuards,
  HttpCode,
  HttpStatus, 
  BadRequestException,
  Query
} from '@nestjs/common';
import { 
  ApiTags, 
  ApiOperation, 
  ApiResponse, 
  ApiBearerAuth,
  ApiBody, 
  ApiQuery
} from '@nestjs/swagger';
import { Request } from 'express';
import { RealIP } from 'nestjs-real-ip';
import { Throttle } from '@nestjs/throttler';

import { AuthService } from './auth.service';
import { DeviceService } from './services/device.service';
import { JwtAuthGuard, RolesGuard, EmailVerifiedGuard } from './guards';
import { GetUser, Public, Roles } from  './decorators/get-user.decorator';
import { UserRole } from '@prisma/client';

import {
  RegisterDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyEmailDto,
  Verify2FADto,
  Disable2FADto,
  RefreshTokenDto,
  AuthResponse,
  TwoFactorResponse,
  MessageResponse,
  TokenResponse,
  Enable2FAResponse,
  RegenerateBackupCodesResponse,
  RegenerateBackupCodesDto,
  BackupCodesResponse,
  UsernameCheckResponse,
  ChangePasswordDto,
  UpdateUsernameDto,
  UpdateNameDto,
} from './dto';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly deviceService: DeviceService,
  ) {}

  // ============= REGISTRATION & LOGIN =============

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User registered successfully' })
  @ApiResponse({ status: 409, description: 'Email or username already exists' })
  @ApiBody({ type: RegisterDto })
  async register(
    @Body() dto: RegisterDto,
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<MessageResponse> {
    return this.authService.register(dto, ipAddress, req.headers['user-agent']);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 900000 } })
  @ApiOperation({ summary: 'User login' })
  @ApiResponse({ status: 200, description: 'Login successful', type: AuthResponse })
  @ApiResponse({ status: 200, description: '2FA required', type: TwoFactorResponse  })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiBody({ type: LoginDto })
  async login(
    @Body() dto: LoginDto, 
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<AuthResponse | TwoFactorResponse> {
    return this.authService.login(dto, ipAddress, req.headers['user-agent']);
  }

  @Public()
  @Post('send-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 900000 } })
  @ApiOperation({ summary: 'Send OTP code via email for 2FA' })
  @ApiResponse({ status: 200, description: 'OTP sent successfully' })
  @ApiResponse({ status: 400, description: 'User not found or 2FA not enabled' })
  @ApiBody({ 
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', format: 'email' }
      },
      required: ['email']
    }
  })
  async sendOTP(@Body() body: { email: string }): Promise<MessageResponse> {
    return this.authService.sendEmailOTP(body.email);
  }

  @Public()
  @Get('info/:id')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiResponse({ 
    status: 200, 
    description: 'User found', 
    schema: {
      type: 'object',
      properties: {
        username: { type: 'string' }, 
        firstName: { type: 'string' }, 
        lastName: { type: 'string' }, 
        email: { type: 'string' } 
      }
    } 
  })
  @ApiResponse({ status: 404, description: 'User not found' })
  async findOne(@Param('id') id: string) {
    return this.authService.findOne(id);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Get('2fa/backup-codes')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get user backup codes' })
  @ApiResponse({ 
    status: 200, 
    description: 'Backup codes retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        backupCodes: { type: 'array', items: { type: 'string' } },
        totalCodes: { type: 'number' },
        message: { type: 'string' }
      }
    }
  })
  @ApiResponse({ status: 403, description: 'Email not verified or 2FA not enabled' })
  @ApiResponse({ status: 404, description: 'No backup codes found' })
  async getBackupCodes(@GetUser('id') userId: string): Promise<BackupCodesResponse> {
    return this.authService.getBackupCodes(userId);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('2fa/regenerate-backup-codes')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 3600000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Regenerate 2FA backup codes' })
  @ApiResponse({ status: 200, description: 'Backup codes regenerated successfully', type: RegenerateBackupCodesResponse })
  @ApiResponse({ status: 401, description: 'Invalid password' })
  @ApiResponse({ status: 403, description: 'Email not verified or 2FA not enabled' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  @ApiBody({ type: RegenerateBackupCodesDto })
  async regenerateBackupCodes(
    @GetUser('id') userId: string,
    @Body() dto: RegenerateBackupCodesDto,
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<RegenerateBackupCodesResponse> {
    return this.authService.regenerateBackupCodes(
      userId, 
      dto.password, 
      ipAddress, 
      req.headers['user-agent']
    );
  }

  @Public()
  @Get('check-username')
  @ApiOperation({ summary: 'Check username availability' })
  @ApiQuery({ name: 'username', type: String, description: 'Username to check', example: 'johndoe' })
  @ApiResponse({ status: 200, description: 'Username availability checked', type: UsernameCheckResponse })
  @ApiResponse({ status: 400, description: 'Invalid username format' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async checkUsername(@Query('username') username: string): Promise<UsernameCheckResponse> {
    if (!username || username.trim().length < 3) {
      throw new BadRequestException('Username must be at least 3 characters long');
    }
    if (username.length > 30) {
      throw new BadRequestException('Username must be at most 30 characters long');
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      throw new BadRequestException('Username can only contain letters, numbers, underscores and hyphens');
    }
    return this.authService.checkUsernameAvailability(username);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'User logout' })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  async logout(
    @GetUser('id') userId: string,
    @Req() req: Request
  ): Promise<MessageResponse> {
    const authHeader = req.headers.authorization;
    const token = authHeader?.replace('Bearer ', '');
    return this.authService.logout(userId, token);
  }

  // ============= PASSWORD MANAGEMENT =============

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 3600000 } })
  @ApiOperation({ summary: 'Request password reset' })
  @ApiResponse({ status: 200, description: 'Password reset email sent (if email exists)' })
  @ApiBody({ type: ForgotPasswordDto })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponse> {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token' })
  @ApiResponse({ status: 200, description: 'Password reset successful' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  @ApiBody({ type: ResetPasswordDto })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponse> {
    return this.authService.resetPassword(dto);
  }

  // ============= EMAIL VERIFICATION =============

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify email address' })
  @ApiResponse({ status: 200, description: 'Email verified successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired code' })
  @ApiBody({ type: VerifyEmailDto })
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<MessageResponse> {
    return this.authService.verifyEmail(dto.email, dto.code);
  }

  // ============= TOKEN MANAGEMENT =============

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token' })
  @ApiResponse({ status: 200, description: 'Tokens refreshed successfully', type: TokenResponse })
  @ApiResponse({ status: 401, description: 'Invalid refresh token' })
  @ApiBody({ type: RefreshTokenDto })
  async refreshTokens(@Body() dto: RefreshTokenDto): Promise<TokenResponse> {
    return this.authService.refreshTokens(dto.refreshToken);
  }

  // ============= 2FA MANAGEMENT =============

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Setup 2FA' })
  @ApiResponse({ status: 200, description: '2FA setup initiated', type: Enable2FAResponse })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  async setup2FA(@GetUser('id') userId: string): Promise<Enable2FAResponse> {
    return this.authService.enable2FA(userId);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('2fa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Verify and enable 2FA' })
  @ApiResponse({ status: 200, description: '2FA enabled successfully' })
  @ApiResponse({ status: 401, description: 'Invalid 2FA code' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  @ApiBody({ type: Verify2FADto })
  async verify2FA(
    @GetUser('id') userId: string,
    @Body() dto: Verify2FADto,
  ): Promise<MessageResponse> {
    return this.authService.verify2FA(userId, dto.token);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Disable 2FA' })
  @ApiResponse({ status: 200, description: '2FA disabled successfully' })
  @ApiResponse({ status: 401, description: 'Invalid password' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  @ApiBody({ type: Disable2FADto })
  async disable2FA(
    @GetUser('id') userId: string,
    @Body() dto: Disable2FADto,
  ): Promise<MessageResponse> {
    return this.authService.disable2FA(userId, dto.password);
  }

  // ============= USER PROFILE =============

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  async getProfile(@GetUser() user: any) {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified,
      twoFactorEnabled: user.twoFactorEnabled,
    };
  }

  // ============= DEVICE MANAGEMENT =============

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Get('devices')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get user devices' })
  @ApiResponse({ status: 200, description: 'Devices retrieved successfully' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  async getUserDevices(@GetUser('id') userId: string) {
    return this.deviceService.getUserDevices(userId);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('devices/:deviceId/remove')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove a device' })
  @ApiResponse({ status: 200, description: 'Device removed successfully' })
  @ApiResponse({ status: 404, description: 'Device not found' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  async removeDevice(
    @GetUser('id') userId: string,
    @Param('deviceId') deviceId: string,
  ): Promise<MessageResponse> {
    return this.deviceService.removeDevice(userId, deviceId);
  }

  // ============= ADMIN ENDPOINTS =============

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Get('admin/users/:userId/devices')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: Get user devices' })
  @ApiResponse({ status: 200, description: 'User devices retrieved successfully' })
  @ApiResponse({ status: 403, description: 'Access denied or email not verified' })
  async getAdminUserDevices(@Param('userId') userId: string) {
    return this.deviceService.getUserDevices(userId);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Post('admin/users/:userId/devices/:deviceId/remove')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: Remove user device' })
  @ApiResponse({ status: 200, description: 'Device removed successfully' })
  @ApiResponse({ status: 404, description: 'Device not found' })
  @ApiResponse({ status: 403, description: 'Access denied or email not verified' })
  async removeAdminUserDevice(
    @Param('userId') userId: string,
    @Param('deviceId') deviceId: string,
  ): Promise<MessageResponse> {
    return this.deviceService.removeDevice(userId, deviceId);
  }

  @Post('update-name')
  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update first and last name' })
  @ApiResponse({ status: 200, description: 'Name updated successfully' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  @ApiBody({ type: UpdateNameDto })
  async updateName(
    @GetUser('id') userId: string,
    @Body() dto: UpdateNameDto,
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<MessageResponse> {
    return this.authService.updateName(userId, dto.firstName, dto.lastName, ipAddress, req.headers['user-agent']);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('update-username')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update username' })
  @ApiResponse({ status: 200, description: 'Username updated successfully' })
  @ApiResponse({ status: 409, description: 'Username already taken' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  @ApiBody({ type: UpdateUsernameDto })
  async updateUsername(
    @GetUser('id') userId: string,
    @Body() dto: UpdateUsernameDto,
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<MessageResponse> {
    return this.authService.updateUsername(userId, dto.username, ipAddress, req.headers['user-agent']);
  }

  @UseGuards(JwtAuthGuard, EmailVerifiedGuard)
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change password (requires old password, 2FA if enabled)' })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({ status: 401, description: 'Invalid current password or 2FA code' })
  @ApiResponse({ status: 403, description: 'Email not verified' })
  @ApiBody({ type: ChangePasswordDto })
  async changePassword(
    @GetUser('id') userId: string,
    @Body() dto: ChangePasswordDto,
    @RealIP() ipAddress: string,
    @Req() req: Request,
  ): Promise<MessageResponse> {
    return this.authService.changePassword(
      userId,
      dto.oldPassword,
      dto.newPassword,
      dto.twoFactorCode,
      ipAddress,
      req.headers['user-agent'],
    );
  }
}
