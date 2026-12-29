import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

const RELATIVE_RETURN_PATH_PATTERN = /^\/(?!\/)(?!.*\\)/;

export class BillingPortalQueryDto {
  @IsOptional()
  @IsString()
  @Matches(RELATIVE_RETURN_PATH_PATTERN, {
    message: 'returnPath must be an origin-relative path',
  })
  @ApiProperty({
    description: 'Origin-relative path to return to after leaving Stripe',
    example: '/acme/~/agent?settings=organization%2Fsubscription',
    required: false,
  })
  readonly returnPath?: string;
}
