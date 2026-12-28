import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { toBooleanOrUnset } from '@api/helpers/dto/optional-boolean.transform';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  SystemModelPinStatus,
} from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';

/** `none` matches a model the system does not pin to any operation. */
export const SYSTEM_USE_NONE = 'none';
const SYSTEM_USE_VALUES = [
  ...Object.values(SystemModelPinStatus),
  SYSTEM_USE_NONE,
] as const;

const splitCommaList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : value;

const MODEL_REGISTRY_STATUSES = [
  'approved',
  'discovered',
  'legacy',
  'pending',
  'rejected',
] as const;

export type ModelRegistryStatus = (typeof MODEL_REGISTRY_STATUSES)[number];

/**
 * Query DTO for filtering and paginating models
 * Inherits pagination, sorting, and common filters from BaseQueryDto
 */
export class ModelsQueryDto extends BaseQueryDto {
  @ApiProperty({
    description: 'Search across model label, key, and description',
    required: false,
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiProperty({
    description: 'Filter by model category',
    enum: ModelCategory,
    enumName: 'ModelCategory',
    required: false,
  })
  @IsOptional()
  @IsEnum(ModelCategory)
  category?: ModelCategory | 'other';

  @ApiProperty({
    description:
      'Filter by any of several categories (comma-separated). Takes precedence over `category` — a catalog group such as Image spans image, image-edit and image-upscale.',
    enum: ModelCategory,
    enumName: 'ModelCategory',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
      : value,
  )
  @IsEnum(ModelCategory, { each: true })
  categories?: ModelCategory[];

  @ApiProperty({
    description: 'Filter by providers (comma-separated)',
    enum: ModelProvider,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
      : value,
  )
  @IsEnum(ModelProvider, { each: true })
  providers?: ModelProvider[];

  @ApiProperty({
    description:
      'Filter by organization - only return models enabled for this organization',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  organizationId?: string;

  @ApiProperty({
    description:
      'With organizationId: also list the models this organization turned off, so they can be turned back on',
    required: false,
  })
  @IsOptional()
  @ValidateIf((o) => o.includeDisabled !== undefined)
  @Transform(toBooleanOrUnset)
  @IsBoolean()
  includeDisabled?: boolean;

  @ApiProperty({
    description: 'Filter by active status',
    required: false,
  })
  @IsOptional()
  @ValidateIf((o) => o.isActive !== undefined)
  @Transform(toBooleanOrUnset)
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    description: 'Filter by provider registry review status',
    enum: MODEL_REGISTRY_STATUSES,
    required: false,
  })
  @IsOptional()
  @IsIn(MODEL_REGISTRY_STATUSES)
  registryStatus?: ModelRegistryStatus;

  @ApiProperty({
    description:
      'When false, hide retired models from the catalog listing. Omitted keeps current unfiltered behavior.',
    required: false,
  })
  @IsOptional()
  @ValidateIf((o) => o.includeRetired !== undefined)
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (value === 'true' || value === true) {
      return true;
    }
    if (value === 'false' || value === false || value === '0' || value === 0) {
      return false;
    }
    return Boolean(value);
  })
  @IsBoolean()
  includeRetired?: boolean;

  @ApiProperty({
    description:
      'Filter by lifecycle (comma-separated). A model the system pins to an operation is always listed, so a dead pin is never hidden.',
    enum: ModelLifecycle,
    enumName: 'ModelLifecycle',
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsEnum(ModelLifecycle, { each: true })
  lifecycles?: ModelLifecycle[];

  @ApiProperty({
    description:
      'Filter by system use (comma-separated): the status of the most urgent operation pinned to the model, or `none` for a model no operation pins.',
    enum: SYSTEM_USE_VALUES,
    isArray: true,
    required: false,
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsIn(SYSTEM_USE_VALUES, { each: true })
  systemUse?: Array<SystemModelPinStatus | typeof SYSTEM_USE_NONE>;
}
