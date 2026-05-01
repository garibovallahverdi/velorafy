import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { GetUser } from '@/auth/decorators/get-user.decorator';
import {
  RegisterPushTokenDto,
  UnregisterPushTokenDto,
} from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('push-token')
  @ApiOperation({ summary: 'Register a push notification token' })
  @ApiResponse({ status: 201, description: 'Push token registered' })
  registerPushToken(
    @GetUser('id') userId: string,
    @Body() dto: RegisterPushTokenDto,
  ) {
    return this.notificationsService.registerPushToken(userId, dto);
  }

  @Delete('push-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a push notification token' })
  @ApiResponse({ status: 200, description: 'Push token deactivated' })
  unregisterPushToken(
    @GetUser('id') userId: string,
    @Body() dto: UnregisterPushTokenDto,
  ) {
    return this.notificationsService.unregisterPushToken(userId, dto.token);
  }
}
