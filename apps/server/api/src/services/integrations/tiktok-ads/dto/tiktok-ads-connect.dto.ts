import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

const ADVERTISER_ID_PATTERN = /^\d{1,32}$/;

/**
 * Body of the token-based TikTok Ads connect. TikTok only lists a token's
 * advertisers to the app that issued it, so the caller names the advertiser.
 */
export class TikTokAdsConnectDto {
  @ApiProperty({
    description: 'A long-term access token of the TikTok API for Business',
  })
  @IsString()
  @MaxLength(500)
  readonly accessToken!: string;

  @ApiProperty({ description: 'The TikTok advertiser ID to connect' })
  @Matches(ADVERTISER_ID_PATTERN, {
    message: 'advertiserId must be the numeric TikTok advertiser ID',
  })
  readonly advertiserId!: string;

  @ApiProperty({ description: 'The brand the ad account is connected to' })
  @IsEntityId()
  readonly brandId!: string;
}
