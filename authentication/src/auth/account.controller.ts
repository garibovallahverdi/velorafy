import { 
  Controller, 
  Get, 
  Post, 
  Delete, 
  Body, 
  Param, 
  UseGuards,
  HttpCode,
  HttpStatus, 
  BadRequestException
} from '@nestjs/common';
import { 
  ApiTags, 
  ApiOperation, 
  ApiResponse, 
  ApiBearerAuth 
} from '@nestjs/swagger';
import { JwtAuthGuard ,RolesGuard} from './guards';
import { GetUser,  AdminOnly,  } from './decorators/get-user.decorator';

import { AccountProvider } from '@prisma/client';
import { AccountService } from './account.service';
import { LinkAccountDto } from './dto';

@ApiTags('Account Management')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
@Controller('accounts')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}
  
  @Get('my-accounts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get current user accounts with limits' })
  @ApiResponse({ status: 200, description: 'User accounts retrieved' })
  async getMyAccounts(@GetUser('id') userId: string) {
    return this.accountService.getUserAccountsWithLimits(userId);
  }

  @Post('link/:provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Link a new account provider' })
  @ApiResponse({ status: 200, description: 'Account linked successfully' })
  @ApiResponse({ status: 400, description: 'Account limit exceeded or invalid provider' })
  @ApiResponse({ status: 409, description: 'Account already linked' })
  async linkAccount(
    @GetUser('id') userId: string,
    @Param('provider') provider: string,
    @Body() dto: LinkAccountDto,
  ) {
    // Validate provider
    if (!Object.values(AccountProvider).includes(provider as AccountProvider)) {
      throw new BadRequestException('Invalid provider');
    }

    return this.accountService.linkAccount(
      userId,
      provider as AccountProvider,
      dto.providerAccountId,
      dto.accessToken,
      dto.refreshToken,
      dto.expiresAt,
    );
  }

  @Delete('unlink/:provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unlink an account provider' })
  @ApiResponse({ status: 200, description: 'Account unlinked successfully' })
  @ApiResponse({ status: 400, description: 'Cannot unlink last account' })
  @ApiResponse({ status: 404, description: 'Account not found' })
  async unlinkAccount(
    @GetUser('id') userId: string,
    @Param('provider') provider: string,
  ) {
    if (!Object.values(AccountProvider).includes(provider as AccountProvider)) {
      throw new BadRequestException('Invalid provider');
    }

    return this.accountService.unlinkAccount(userId, provider as AccountProvider);
  }

  @Get('limits')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get account limits configuration' })
  @ApiResponse({ status: 200, description: 'Account limits configuration' })
  async getAccountLimits() {
    return this.accountService.getAccountLimitsConfig();
  }

  // ============= ADMIN ENDPOINTS =============

  @Get('admin/statistics')
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get account statistics (Admin only)' })
  @ApiResponse({ status: 200, description: 'Account statistics retrieved' })
  @ApiResponse({ status: 403, description: 'Admin access required' })
  async getAccountStatistics() {
    return this.accountService.getAccountStatistics();
  }

  @Get('admin/exceeding-limits')
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get users exceeding account limits (Admin only)' })
  @ApiResponse({ status: 200, description: 'Users exceeding limits retrieved' })
  async getUsersExceedingLimits() {
    return this.accountService.getUsersExceedingLimits();
  }

  @Get('admin/user/:userId/accounts')
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get specific user accounts (Admin only)' })
  @ApiResponse({ status: 200, description: 'User accounts retrieved' })
  async getUserAccounts(@Param('userId') userId: string) {
    return this.accountService.getUserAccountsWithLimits(userId);
  }

  @Delete('admin/user/:userId/account/:provider')
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin force unlink user account' })
  @ApiResponse({ status: 200, description: 'Account unlinked by admin' })
  async adminUnlinkAccount(
    @Param('userId') userId: string,
    @Param('provider') provider: string,
  ) {
    if (!Object.values(AccountProvider).includes(provider as AccountProvider)) {
      throw new BadRequestException('Invalid provider');
    }

    // Admin can force unlink (with override)
    return this.accountService.adminUnlinkAccount(userId, provider as AccountProvider);
  }
}
