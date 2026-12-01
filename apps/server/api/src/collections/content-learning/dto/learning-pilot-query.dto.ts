import { IsEntityId } from '@api/helpers/validation/entity-id.validator';

/**
 * The tenant a superadmin acts for. The tenant-context interceptor pins the
 * request to it, so every query the pilot service runs stays inside it.
 */
export class LearningPilotTenantQueryDto {
  @IsEntityId() organizationId!: string;
}
