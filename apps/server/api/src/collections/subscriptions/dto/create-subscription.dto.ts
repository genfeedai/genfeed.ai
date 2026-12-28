import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsOmittable } from '@api/helpers/validation/is-omittable.validator';
import {
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
} from '@genfeedai/pricing';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';

const STRIPE_PRICE_ID_PATTERN = /^price_[a-zA-Z0-9]+$/;

export class CreateSubscriptionPreviewDto {
  @IsString()
  @IsNotEmpty()
  @Matches(STRIPE_PRICE_ID_PATTERN, {
    message: 'Invalid Stripe price ID format',
  })
  @ApiProperty({
    description: 'The price identifier for the subscription preview',
    required: true,
  })
  readonly price!: string;
}

/** The $5 start is sold below the top-up minimum, at its own amount only. */
function isStarterAmount(dto: CreateCheckoutSessionDto): boolean {
  return (
    dto.offer === ONBOARDING_STARTER_OFFER &&
    dto.quantity === ONBOARDING_STARTER_PACK.credits
  );
}

export class CreateCheckoutSessionDto {
  @IsString()
  @IsNotEmpty()
  @Matches(STRIPE_PRICE_ID_PATTERN, {
    message: 'Invalid Stripe price ID format',
  })
  @ApiProperty({
    description: 'The Stripe price ID for the checkout session',
    required: true,
  })
  readonly stripePriceId!: string;

  @ValidateIf((dto: CreateCheckoutSessionDto) => !isStarterAmount(dto))
  @IsNumber()
  @Min(1000)
  @IsOptional()
  @Type(() => Number)
  @ApiProperty({
    default: 1000,
    description:
      'Credits to buy: at least 1,000, or 500 with the onboarding-starter offer.',
    minimum: ONBOARDING_STARTER_PACK.credits,
    required: false,
  })
  readonly quantity?: number;

  @IsEntityId()
  @IsOmittable()
  @ApiProperty({
    description:
      'The organization the payer was shown. Checkout bills the session organization and is refused when this names another one.',
    required: false,
  })
  readonly organizationId?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Custom success redirect URL after checkout',
    required: false,
  })
  readonly successUrl?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Custom cancel redirect URL for checkout',
    required: false,
  })
  readonly cancelUrl?: string;

  @IsOptional()
  @IsIn([ONBOARDING_STARTER_OFFER])
  @ApiProperty({
    description:
      'A first-payment offer on the PAYG price: onboarding-starter is $5 for $10 of credits. The server sets the amount.',
    enum: [ONBOARDING_STARTER_OFFER],
    required: false,
  })
  readonly offer?: typeof ONBOARDING_STARTER_OFFER;
}

export class CreateSubscriptionDto {
  @IsEntityId()
  @ApiProperty({
    description: 'The organization ID that owns the subscription',
    required: true,
  })
  readonly organizationId!: string;

  @IsEntityId()
  @ApiProperty({
    description: 'The customer ID associated with the subscription',
    required: true,
  })
  readonly customerId!: string;

  // admin user id
  @IsString()
  @IsNotEmpty()
  @ApiProperty({
    description: 'The admin user ID who created the subscription',
    required: true,
  })
  readonly userId!: string;

  @IsString()
  @IsOptional()
  @ApiProperty({ description: 'The Stripe subscription ID', required: false })
  readonly stripeSubscriptionId?: string;

  @IsOptional()
  @IsString()
  @Matches(STRIPE_PRICE_ID_PATTERN, {
    message: 'Invalid Stripe price ID format',
  })
  @ApiProperty({
    description: 'The Stripe price ID for this subscription',
    required: false,
  })
  readonly stripePriceId?: string;

  @IsString()
  @IsNotEmpty()
  @ApiProperty({
    description: 'The current status of the subscription',
    required: true,
  })
  readonly status!: string;

  @IsDate()
  @IsOptional()
  @ApiProperty({
    description: 'When the current billing period ends',
    required: false,
  })
  readonly currentPeriodEnd?: Date;

  @IsDate()
  @IsOptional()
  @ApiProperty({
    description: 'When the current billing period starts',
    required: false,
  })
  readonly currentPeriodStart?: Date;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether the subscription will cancel at period end',
    required: false,
  })
  readonly cancelAtPeriodEnd?: boolean;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'The billing plan for the subscription',
    required: false,
  })
  readonly plan?: string;
}
