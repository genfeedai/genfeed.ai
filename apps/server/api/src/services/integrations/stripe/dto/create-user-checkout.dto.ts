import {
  PAYG_CREDITS_PER_USD,
  PAYG_MAX_PURCHASE_USD,
  PAYG_MIN_PURCHASE_USD,
} from '@genfeedai/pricing';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

const STRIPE_PRICE_ID_PATTERN = /^price_[A-Za-z0-9]+$/;

export class CreateUserCheckoutDto {
  @IsString()
  @IsNotEmpty()
  @Matches(STRIPE_PRICE_ID_PATTERN, {
    message: 'Invalid Stripe price ID format',
  })
  @ApiProperty({
    description: 'The configured PAYG Stripe price ID',
    required: true,
  })
  readonly stripePriceId!: string;

  @IsOptional()
  @IsInt()
  @Min(PAYG_MIN_PURCHASE_USD * PAYG_CREDITS_PER_USD)
  @Max(PAYG_MAX_PURCHASE_USD * PAYG_CREDITS_PER_USD)
  @Type(() => Number)
  @ApiProperty({
    description: 'Whole Genfeed credits to purchase at the canonical PAYG rate',
    maximum: PAYG_MAX_PURCHASE_USD * PAYG_CREDITS_PER_USD,
    minimum: PAYG_MIN_PURCHASE_USD * PAYG_CREDITS_PER_USD,
    required: false,
  })
  readonly quantity?: number;
}
