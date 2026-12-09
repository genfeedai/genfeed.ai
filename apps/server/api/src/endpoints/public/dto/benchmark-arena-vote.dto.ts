import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export const BENCHMARK_ARENA_CHOICES = ['a', 'b', 'tie'] as const;
export type BenchmarkArenaChoice = (typeof BENCHMARK_ARENA_CHOICES)[number];

const SLUG_PATTERN = /^[a-z0-9-]+$/;
const MATCH_ID_PATTERN = /^[a-z0-9._:~-]+$/i;
const CONTESTANT_ID_PATTERN = /^[a-z0-9.-]+$/;

/** One anonymous blind A/B vote submitted from the public benchmark arena. */
export class BenchmarkArenaVoteDto {
  @ApiProperty({
    description: 'Published benchmark season key (e.g. s1-image)',
    example: 's1-image',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(SLUG_PATTERN)
  seasonKey!: string;

  @ApiProperty({
    description: 'Published benchmark match key from the season journal',
    example:
      's1-image:text-in-image:bytedance.seedream-5-pro~google.nano-banana-2',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(MATCH_ID_PATTERN)
  matchKey!: string;

  @ApiProperty({
    description: 'Task key for the match being judged',
    example: 'text-in-image',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(SLUG_PATTERN)
  taskKey!: string;

  @ApiProperty({
    description: 'Canonical contestant id in slot A of the published match',
    example: 'bytedance.seedream-5-pro',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(CONTESTANT_ID_PATTERN)
  contestantA!: string;

  @ApiProperty({
    description: 'Canonical contestant id in slot B of the published match',
    example: 'google.nano-banana-2',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(CONTESTANT_ID_PATTERN)
  contestantB!: string;

  @ApiProperty({
    description: 'Voter choice in canonical match coordinates (a, b, or tie)',
    enum: BENCHMARK_ARENA_CHOICES,
  })
  @IsIn(BENCHMARK_ARENA_CHOICES)
  choice!: BenchmarkArenaChoice;
}
