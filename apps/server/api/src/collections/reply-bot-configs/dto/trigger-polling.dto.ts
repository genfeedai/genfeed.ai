import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';

/** Body of a manual bot poll. The organization comes from the session. */
export class TriggerPollingDto {
  @ApiProperty({ description: 'A credential of the organization to poll with' })
  @IsEntityId()
  credentialId!: string;
}
