import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  Put,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { UsersService } from './user.service';
import {
  CreateUserDto,
  UpdateUserDto,
  SuspendUserDto,
  UserQueryDto,
  UserResponseDto,
  PaginatedUsersDto,
  UserStatsDto,
} from './dto/user.dto';
import { EmailVerifiedGuard, JwtAuthGuard, RolesGuard } from '@/auth/guards';
import { GetUser, Roles } from '@/auth/decorators/get-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Users (Admin)')
@ApiBearerAuth()
@Controller('auth/admin/users')
@UseGuards(JwtAuthGuard, EmailVerifiedGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Get user statistics' })
  @ApiResponse({ status: 200, description: 'User statistics retrieved successfully', type: UserStatsDto })
  async getUserStats(): Promise<UserStatsDto> {
    return this.usersService.getUserStats();
  }

  @Get()
  @ApiOperation({ summary: 'Get all users with pagination and filtering' })
  @ApiResponse({ status: 200, description: 'Users retrieved successfully', type: PaginatedUsersDto })
  async findAll(@Query() query: UserQueryDto): Promise<PaginatedUsersDto> {
    return this.usersService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new user' })
  @ApiResponse({ status: 201, description: 'User created successfully', type: UserResponseDto })
  @ApiResponse({ status: 409, description: 'Email or username already exists' })
  async create(
    @Body() createUserDto: CreateUserDto,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.create(createUserDto, adminId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiResponse({ status: 200, description: 'User found', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  async findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update user' })
  @ApiResponse({ status: 200, description: 'User updated successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'Email or username already exists' })
  async update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.update(id, updateUserDto, adminId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete user' })
  @ApiResponse({ status: 200, description: 'User deleted successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 400, description: 'Cannot delete super admin users' })
  async remove(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ) {
    return this.usersService.remove(id, adminId);
  }

  @Put(':id/suspend')
  @ApiOperation({ summary: 'Suspend user' })
  @ApiResponse({ status: 200, description: 'User suspended successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 400, description: 'Cannot suspend super admin users' })
  async suspend(
    @Param('id') id: string,
    @Body() suspendUserDto: SuspendUserDto,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.suspend(id, suspendUserDto, adminId);
  }

  @Put(':id/unsuspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unsuspend user' })
  @ApiResponse({ status: 200, description: 'User unsuspended successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 400, description: 'User is not suspended' })
  async unsuspend(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.unsuspend(id, adminId);
  }

  @Put(':id/ban')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ban user' })
  @ApiResponse({ status: 200, description: 'User banned successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 400, description: 'Cannot ban super admin users' })
  async ban(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.ban(id, adminId);
  }

  @Put(':id/unban')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unban user' })
  @ApiResponse({ status: 200, description: 'User unbanned successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 400, description: 'User is not banned' })
  async unban(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.unban(id, adminId);
  }

  @Put(':id/reset-2fa')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset user two-factor authentication' })
  @ApiResponse({ status: 200, description: '2FA reset successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  async resetTwoFactor(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.resetTwoFactor(id, adminId);
  }

  @Put(':id/unlock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unlock user account' })
  @ApiResponse({ status: 200, description: 'Account unlocked successfully', type: UserResponseDto })
  @ApiResponse({ status: 404, description: 'User not found' })
  async unlockAccount(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ): Promise<UserResponseDto> {
    return this.usersService.unlockAccount(id, adminId);
  }

  @Get(':id/devices')
  @ApiOperation({ summary: 'Get user devices' })
  @ApiResponse({ status: 200, description: 'User devices retrieved successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async getUserDevices(@Param('id') id: string) {
    return this.usersService.getUserDevices(id);
  }

  @Put(':id/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke all user sessions' })
  @ApiResponse({ status: 200, description: 'All user sessions revoked successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async revokeUserSessions(
    @Param('id') id: string,
    @GetUser('id') adminId: string,
  ) {
    return this.usersService.revokeUserSessions(id, adminId);
  }
}