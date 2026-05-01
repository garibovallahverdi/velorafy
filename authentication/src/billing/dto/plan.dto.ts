import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PlanTier } from '@prisma/client';

export class SelectPlanDto {
  @ApiProperty({ enum: ['free', 'lite', 'pro'], description: 'Plan tier' })
  @IsIn(['free', 'lite', 'pro'])
  tier: 'free' | 'lite' | 'pro';

  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], default: 'monthly' })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly';
}
