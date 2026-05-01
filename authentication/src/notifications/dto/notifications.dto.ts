import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegisterPushTokenDto {
  @ApiProperty({ description: 'Expo push token or provider token' })
  @IsString()
  @IsNotEmpty()
  token: string;

  @ApiPropertyOptional({ description: 'Platform name (ios, android, web)' })
  @IsString()
  @IsOptional()
  platform?: string;

  @ApiPropertyOptional({ description: 'Client device identifier' })
  @IsString()
  @IsOptional()
  deviceId?: string;
}

export class UnregisterPushTokenDto {
  @ApiProperty({ description: 'Expo push token or provider token' })
  @IsString()
  @IsNotEmpty()
  token: string;
}
