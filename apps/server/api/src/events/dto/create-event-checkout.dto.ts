import { EventAttributionDto } from '@api/events/dto/event-attribution.dto';
import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** An upload id is a cuid the server issued; any other shape is refused before a lookup. */
const UPLOAD_ID_SHAPE = /^[a-z0-9]{16,40}$/;

export class CreateEventCheckoutDto {
  @Matches(UPLOAD_ID_SHAPE)
  readonly uploadId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  readonly lookKeys!: string[];

  /** Photos in the pack; the server checks it is one the event sells. */
  @IsInt()
  @Min(1)
  @Max(100)
  readonly photos!: number;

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
