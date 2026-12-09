import { EventAttributionDto } from '@api/events/dto/event-attribution.dto';
import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class CreateEventCheckoutDto {
  @IsString()
  @MaxLength(64)
  readonly uploadId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  readonly lookKeys!: string[];

  @IsEmail()
  @MaxLength(254)
  readonly email!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EventAttributionDto)
  readonly attribution?: EventAttributionDto;

  @IsOptional()
  @IsIn(EVENT_LOCALES)
  readonly locale?: EventLocale;
}
