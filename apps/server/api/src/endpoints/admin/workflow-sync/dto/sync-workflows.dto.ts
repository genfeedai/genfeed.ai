import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

const REF_PATTERN = /^[A-Za-z0-9._/-]{1,200}$/;

/** Dry run is the default; pass `dryRun: false` to apply the refresh. */
export class SyncWorkflowsDto {
  @ApiProperty({ default: true, required: false })
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;

  @ApiProperty({
    description:
      'Branch, tag or commit of genfeedai/catalog for a dry run (default: the default branch). A live run needs the full commit SHA the dry run reported.',
    required: false,
  })
  @IsString()
  @Matches(REF_PATTERN)
  @IsOptional()
  ref?: string;
}
