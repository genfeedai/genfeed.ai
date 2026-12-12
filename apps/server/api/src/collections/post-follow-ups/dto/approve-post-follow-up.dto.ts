import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ApprovePostFollowUpDto {
  /**
   * The `reviewFingerprint` of what the person reviewed. The approval is
   * refused when the follow-up changed since.
   */
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @ApiProperty()
  readonly reviewFingerprint!: string;
}
