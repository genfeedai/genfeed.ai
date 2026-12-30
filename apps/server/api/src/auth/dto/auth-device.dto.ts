import { IsEntityId } from '@api/helpers/validation/entity-id.validator';

export class SignOutDeviceDto {
  @IsEntityId()
  deviceId!: string;
}
