import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from '@/auth/decorators/get-user.decorator';
import { SelectPlanDto } from './dto/plan.dto';
import { PlanService } from './plan.service';
import { QuotaService } from './quota.service';
import { BillingPeriod, PlanTier } from '@prisma/client';

@ApiTags('billing')
@Controller('billing')
export class PlanController {
  constructor(
    private readonly planService: PlanService,
    private readonly quotaService: QuotaService,
  ) {}

  @Get('plans')
  @ApiOperation({ summary: 'List available plans' })
  async listPlans() {
    return this.planService.listPlans();
  }

  @Get('me/plan')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current subscription and plan' })
  async getCurrentPlan(@GetUser('id') userId: string) {
    return this.planService.getCurrentPlan(userId);
  }

  @Get('me/quota')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current quota usage (music generations)' })
  async getQuota(@GetUser('id') userId: string) {
    return this.quotaService.getQuotaState(userId);
  }

  @Get('me/payments')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List the user’s payment history (invoices)' })
  async listPayments(@GetUser('id') userId: string, @Query() query: any) {
    return this.planService.listPayments(userId, {
      limit: Number(query?.limit) || undefined,
      offset: Number(query?.offset) || undefined,
    });
  }

  @Post('plans/select')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Select plan (subscription switch)' })
  async selectPlan(@GetUser('id') userId: string, @Body() body: SelectPlanDto) {
    return this.planService.selectPlan(
      userId,
      body.tier as PlanTier,
      (body.billingPeriod as BillingPeriod) ?? 'monthly',
    );
  }
}
