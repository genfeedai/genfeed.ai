import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';

/** A phone number in E.164 form, as the WhatsApp channel of Twilio expects. */
const E164_PHONE = /^\+[1-9]\d{6,14}$/u;

/** A Twilio content template id: `HX` followed by 32 hex digits. */
const CONTENT_SID = /^HX[0-9a-f]{32}$/iu;

const MAX_TEMPLATE_VARIABLES = 50;
const MAX_TEMPLATE_VARIABLE_LENGTH = 1024;

/** Every template variable is a string, and there are only a few of them. */
function IsTemplateVariables(
  options?: ValidationOptions,
): (target: object, propertyName: string) => void {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isTemplateVariables',
      options: {
        message: `${propertyName} must map up to ${MAX_TEMPLATE_VARIABLES} names to short strings`,
        ...options,
      },
      propertyName,
      target: target.constructor,
      validator: {
        validate: (value: unknown): boolean => {
          if (typeof value !== 'object' || value === null) {
            return false;
          }
          const entries = Object.entries(value);
          return (
            entries.length <= MAX_TEMPLATE_VARIABLES &&
            entries.every(
              ([, entry]) =>
                typeof entry === 'string' &&
                entry.length <= MAX_TEMPLATE_VARIABLE_LENGTH,
            )
          );
        },
      },
    });
  };
}

/**
 * The brand a WhatsApp message is sent for. The controller looks it up inside
 * the caller's organization before anything is sent.
 */
export class WhatsappSendMessageDto {
  @ApiProperty()
  @IsEntityId()
  readonly brandId!: string;

  @ApiProperty({ description: 'Recipient phone number in E.164 form' })
  @IsString()
  @Matches(E164_PHONE)
  readonly to!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1600)
  readonly body!: string;

  @ApiPropertyOptional({ description: 'Public https URL of the media to send' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  readonly mediaUrl?: string;
}

export class WhatsappSendTemplateDto {
  @ApiProperty()
  @IsEntityId()
  readonly brandId!: string;

  @ApiProperty({ description: 'Recipient phone number in E.164 form' })
  @IsString()
  @Matches(E164_PHONE)
  readonly to!: string;

  @ApiProperty({ description: 'Twilio content template id (HX...)' })
  @IsString()
  @IsNotEmpty()
  @Matches(CONTENT_SID)
  readonly templateSid!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  @IsTemplateVariables()
  readonly variables?: Record<string, string>;
}
