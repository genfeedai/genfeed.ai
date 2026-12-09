import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

const CONTENT_PLAN_MAX_DAYS = 90;

/** Body of a persona content plan. The persona and organization come from the route and the session. */
export class GeneratePersonaContentPlanDto {
  @ApiPropertyOptional({
    default: 1,
    maximum: CONTENT_PLAN_MAX_DAYS,
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CONTENT_PLAN_MAX_DAYS)
  days?: number;

  @ApiPropertyOptional({
    description:
      'A credential of the organization. When set, a draft post is created for each entry of the plan.',
  })
  @IsOptional()
  @IsEntityId()
  credentialId?: string;
}
