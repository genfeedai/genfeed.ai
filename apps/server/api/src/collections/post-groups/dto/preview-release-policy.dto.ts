import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsArray, IsOptional, IsString } from 'class-validator';

/**
 * Body of `POST /post-groups/policy-preview`: either the `releases` a call
 * would create, or an existing `releaseId` with the `action` that would run.
 * The release shapes are checked by the batch service, as for `/batch`.
 */
export class PreviewReleasePolicyDto {
  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsEntityId()
  releaseId?: string;

  @IsOptional()
  @IsArray()
  releases?: unknown[];

  @IsOptional()
  @IsString()
  scheduledDate?: string;
}
