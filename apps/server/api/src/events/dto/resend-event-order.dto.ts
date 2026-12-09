import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class ResendEventOrderDto {
  @IsString()
  @MaxLength(32)
  readonly slug!: string;

  @IsEmail()
  @MaxLength(254)
  readonly email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4096)
  readonly turnstileToken?: string;

  @IsOptional()
  @IsIn(EVENT_LOCALES)
  readonly locale?: EventLocale;
}
