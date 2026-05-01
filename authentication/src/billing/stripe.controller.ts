import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { GetUser } from '@/auth/decorators/get-user.decorator';
import { Public } from '@/auth/guards';
import {
  CreateCheckoutDto,
  CreatePaymentSheetDto,
  CreatePortalDto,
} from './dto/stripe.dto';
import { StripeService } from './stripe.service';

@ApiTags('billing')
@Controller('billing/stripe')
export class StripeController {
  private readonly logger = new Logger(StripeController.name);

  constructor(private readonly stripeService: StripeService) {}

  @Post('checkout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Open a Stripe Checkout Session for a paid plan upgrade' })
  async createCheckout(
    @GetUser('id') userId: string,
    @Body() body: CreateCheckoutDto,
  ) {
    return this.stripeService.createCheckoutSession(userId, {
      tier: body.tier,
      billingPeriod: (body.billingPeriod as any) || 'monthly',
      successUrl: body.successUrl,
      cancelUrl: body.cancelUrl,
    });
  }

  @Post('portal')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Open the Stripe Customer Portal (cancel/update card)' })
  async createPortal(
    @GetUser('id') userId: string,
    @Body() body: CreatePortalDto,
  ) {
    return this.stripeService.createPortalSession(userId, body.returnUrl);
  }

  @Post('payment-sheet')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create the params required by Stripe React Native PaymentSheet (in-app subscription).',
  })
  async createPaymentSheet(
    @GetUser('id') userId: string,
    @Body() body: CreatePaymentSheetDto,
  ) {
    return this.stripeService.createPaymentSheet(userId, {
      tier: body.tier,
      billingPeriod: (body.billingPeriod as any) || 'monthly',
    });
  }

  @Public()
  @Get('config')
  @ApiOperation({
    summary:
      'Public config — publishable key + currency.  Mobile fetches once on boot.',
  })
  async getConfig() {
    return this.stripeService.getPublicConfig();
  }

  @Post('sync')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Pull the user latest subscription state from Stripe and mirror it into the DB.  Use right after PaymentSheet completes so the plan flips instantly without waiting for the webhook.',
  })
  async sync(@GetUser('id') userId: string) {
    return this.stripeService.syncFromStripe(userId);
  }

  @Post('cancel')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Schedule the active paid subscription for cancellation at period end.',
  })
  async cancel(@GetUser('id') userId: string) {
    return this.stripeService.cancelSubscription(userId);
  }

  @Post('reactivate')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Undo a scheduled cancellation while the period is still active.',
  })
  async reactivate(@GetUser('id') userId: string) {
    return this.stripeService.reactivateSubscription(userId);
  }

  /**
   * Stripe webhook endpoint.  Public (no JWT) — auth is the signature header.
   *
   * The body MUST stay raw (Buffer) for HMAC verification — see main.ts where
   * we register a route-scoped raw body parser for this exact path.  If the
   * raw buffer is unavailable we fail closed with 400 instead of risking a
   * spoofed event.
   */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stripe webhook receiver (raw body, signature verified)' })
  async webhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature?: string,
  ) {
    if (!signature) {
      throw new BadRequestException('Missing stripe-signature header.');
    }
    const raw = (req as any).rawBody as Buffer | undefined;
    if (!raw) {
      throw new BadRequestException(
        'Raw body unavailable — webhook signature cannot be verified.',
      );
    }

    let event;
    try {
      event = this.stripeService.constructEvent(raw, signature);
    } catch (error: any) {
      this.logger.warn(`Stripe signature verification failed: ${error?.message || error}`);
      throw new BadRequestException('Invalid Stripe signature.');
    }

    try {
      await this.stripeService.handleEvent(event);
    } catch (error: any) {
      // Surface 500 so Stripe retries; don't leak details.
      this.logger.error(
        `Stripe event ${event.type} handling failed: ${error?.message || error}`,
      );
      throw error;
    }

    return { received: true };
  }
}
