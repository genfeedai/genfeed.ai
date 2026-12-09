import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class AddEventLooksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  readonly lookKeys!: string[];

  @IsOptional()
  @IsIn(EVENT_LOCALES)
  readonly locale?: EventLocale;
}
