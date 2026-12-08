import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const POST_TEXT_MAX = 10_000;
const AUTHOR_MAX = 200;

/** Body of a dry run of a reply bot: one incoming post. */
export class TestReplyGenerationDto {
  @ApiProperty({ description: 'Text of the incoming post' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(POST_TEXT_MAX)
  readonly content!: string;

  @ApiProperty({ description: 'Handle or name of the author' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AUTHOR_MAX)
  readonly author!: string;
}
