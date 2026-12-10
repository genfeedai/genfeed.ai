import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** A further pack for a paid order: any looks, including ones it already has. */
export class AddEventLooksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  readonly lookKeys!: string[];

  /** Photos in the pack bought for these looks. */
  @IsInt()
  @Min(1)
  @Max(100)
  readonly photos!: number;

  @IsOptional()
  @IsIn(EVENT_LOCALES)
  readonly locale?: EventLocale;
}
