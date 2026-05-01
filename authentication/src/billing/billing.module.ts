import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { QuotaService } from './quota.service';
import { PlanController } from './plan.controller';
import { PlanService } from './plan.service';
import { StripeService } from './stripe.service';
import { StripeController } from './stripe.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PlanController, StripeController],
  providers: [QuotaService, PlanService, StripeService],
  exports: [QuotaService, PlanService, StripeService],
})
export class BillingModule {}
