import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsUUID } from 'class-validator';

export class DecideRuleRewriteDto {
  @IsEntityId()
  brandId!: string;

  /** The suggestion the person saw; a newer one is never decided by mistake. */
  @IsUUID()
  proposalId!: string;
}
