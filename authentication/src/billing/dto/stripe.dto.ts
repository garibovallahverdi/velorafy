import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateCheckoutDto {
  @ApiProperty({ enum: ['lite', 'pro'], description: 'Paid plan tier' })
  @IsIn(['lite', 'pro'])
  tier: 'lite' | 'pro';

  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], default: 'monthly' })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly';

  @ApiPropertyOptional({ description: 'URL the user is sent to after success.' })
  @IsOptional()
  @IsString()
  successUrl?: string;

  @ApiPropertyOptional({ description: 'URL the user is sent to on cancel.' })
  @IsOptional()
  @IsString()
  cancelUrl?: string;
}

export class CreatePortalDto {
  @ApiPropertyOptional({ description: 'URL Stripe returns the user to after the portal closes.' })
  @IsOptional()
  @IsString()
  returnUrl?: string;
}

export class CreatePaymentSheetDto {
  @ApiProperty({ enum: ['lite', 'pro'], description: 'Paid plan tier' })
  @IsIn(['lite', 'pro'])
  tier: 'lite' | 'pro';

  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], default: 'monthly' })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly';
}
