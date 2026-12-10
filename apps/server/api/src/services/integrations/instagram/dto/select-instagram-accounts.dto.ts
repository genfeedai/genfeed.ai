import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

/**
 * The accounts ticked after the Instagram OAuth verify. The ids belong to
 * Instagram; the controller reads the accounts the credential is allowed to
 * use again and ignores any id that is not one of them.
 */
export class SelectInstagramAccountsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(200, { each: true })
  readonly externalIds!: string[];
}
