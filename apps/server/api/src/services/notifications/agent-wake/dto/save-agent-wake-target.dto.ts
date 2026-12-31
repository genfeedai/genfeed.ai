import {
  IsNotEmpty,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
} from 'class-validator';

/** Anything a header value may not hold, spaces included. */
const HEADER_SAFE_KEY_PATTERN = /^[\x21-\x7e]+$/;

export class SaveAgentWakeTargetDto {
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  url!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  @Matches(HEADER_SAFE_KEY_PATTERN, {
    message: 'key must have no spaces or line breaks',
  })
  key!: string;
}
