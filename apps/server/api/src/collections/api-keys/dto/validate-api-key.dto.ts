import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** Body of an API key check. */
export class ValidateApiKeyDto {
  @ApiProperty({ description: 'The key to check' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  readonly key!: string;
}
