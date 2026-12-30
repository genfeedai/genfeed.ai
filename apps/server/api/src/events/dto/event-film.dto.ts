import { EventAttributionDto } from '@api/events/dto/event-attribution.dto';
import { UploadEventPhotoDto } from '@api/events/dto/upload-event-photo.dto';
import { EVENT_LOCALES, type EventLocale } from '@api/events/event-locale.util';
import {
  EVENT_SLUGS,
  type EventSlug,
  FILM_ADDONS,
  FILM_FORMATS,
  FILM_MAX_PETS,
  FILM_PET_LIMITS,
  FILM_PET_SPECIES,
  FILM_RECIPIENTS,
  FILM_TIERS,
  FILM_TYPES,
  type FilmAddon,
  type FilmFormat,
  type FilmPetSpecies,
  type FilmRecipient,
  type FilmTier,
  type FilmType,
} from '@genfeedai/contracts/constants';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const NON_BLANK = /\S/;
const UPLOAD = /^[a-z0-9]{16,40}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export class FilmCheckoutDto {
  @IsArray()
  @ArrayUnique()
  @IsIn(FILM_ADDONS, { each: true })
  readonly addons!: FilmAddon[];

  @IsIn(FILM_TIERS)
  readonly tier!: FilmTier;
}

export class FilmPetDto {
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(FILM_PET_LIMITS.name)
  readonly name!: string;

  @IsIn(FILM_PET_SPECIES)
  readonly species!: FilmPetSpecies;

  @ValidateIf(
    (pet: FilmPetDto) =>
      pet.species === 'other' || pet.otherSpecies !== undefined,
  )
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(FILM_PET_LIMITS.otherSpecies)
  readonly otherSpecies?: string;

  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(FILM_PET_LIMITS.appearance)
  readonly appearance!: string;
}

export class FilmPreviewDto extends UploadEventPhotoDto {
  /** Christmas when absent: its pages were live before other events sold films. */
  @IsIn(EVENT_SLUGS)
  readonly slug: EventSlug = 'christmas';

  @IsIn(FILM_TIERS)
  readonly tier!: FilmTier;

  /** Upright when absent: questionnaires opened before the choice existed. */
  @IsIn(FILM_FORMATS)
  readonly format: FilmFormat = 'portrait';

  @IsIn(FILM_TYPES)
  readonly filmType!: FilmType;

  @IsIn(EVENT_LOCALES)
  readonly locale!: EventLocale;

  @IsIn(FILM_RECIPIENTS)
  readonly recipient!: FilmRecipient;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @Matches(NON_BLANK, { each: true })
  @MaxLength(32, { each: true })
  readonly names!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(32)
  @IsString({ each: true })
  @MaxLength(400, { each: true })
  readonly answers!: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @Matches(NON_BLANK, { each: true })
  @MaxLength(250, { each: true })
  readonly descriptions?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(FILM_MAX_PETS)
  @ValidateNested({ each: true })
  @Type(() => FilmPetDto)
  readonly pets?: FilmPetDto[];

  /** A voice ID from the narrator preset of `locale`; the render ignores any other. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  readonly narrator?: string;

  @IsOptional()
  @IsString()
  @Matches(NON_BLANK)
  @MaxLength(400)
  readonly letter?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  readonly email?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @Matches(UPLOAD, { each: true })
  readonly uploadIds?: string[];

  @IsOptional()
  @Matches(TOKEN)
  readonly photoOrderToken?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EventAttributionDto)
  readonly attribution?: EventAttributionDto;
}

export class FilmApprovalDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @Matches(NON_BLANK, { each: true })
  @MaxLength(140, { each: true })
  readonly lines!: string[];
}

export class FilmRegenerationDto {
  @IsInt()
  @Min(0)
  readonly position!: number;
}
