import { IsNotEmpty, IsString } from 'class-validator';

export class DecideRuleRewriteDto {
  @IsString()
  @IsNotEmpty()
  brandId!: string;

  /** The suggestion the person saw; a newer one is never decided by mistake. */
  @IsString()
  @IsNotEmpty()
  proposalId!: string;
}
