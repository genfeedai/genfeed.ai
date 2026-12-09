import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import type { TelegramAuthData } from '@api/services/integrations/telegram/services/telegram.service';
import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

/**
 * Body of the Telegram group connect route. The brand is looked up inside the
 * caller's organization by the controller, so a brand of another organization
 * is refused before a link is created.
 */
export class TelegramGroupConnectDto {
  @ApiProperty({ description: 'The brand the Telegram group is linked to' })
  @IsEntityId()
  brandId!: string;
}

/**
 * Body of the Telegram login verify route. `authData` is the widget payload
 * as Telegram signed it: its hash covers every field, so it is checked as an
 * object here and TelegramService verifies the signature over the whole of it.
 */
export class TelegramVerifyDto {
  @ApiProperty({ description: 'The brand the Telegram account is linked to' })
  @IsEntityId()
  brandId!: string;

  @ApiProperty({ description: 'The Telegram login widget payload' })
  @IsObject()
  authData!: TelegramAuthData;
}
