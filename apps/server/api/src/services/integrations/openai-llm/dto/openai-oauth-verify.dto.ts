import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

/**
 * Body of the OpenAI OAuth verify. The state is looked up server side and the
 * organization it names must be the caller's, so these are only bounded here.
 */
export class OpenAiOAuthVerifyDto {
  @ApiProperty({ description: 'The authorization code' })
  @IsString()
  @MaxLength(4096)
  readonly code!: string;

  @ApiProperty({ description: 'The state issued by connect' })
  @IsString()
  @MaxLength(4096)
  readonly state!: string;
}
