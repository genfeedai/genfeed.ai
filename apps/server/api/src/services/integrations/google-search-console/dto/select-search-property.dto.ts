import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SelectSearchPropertyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  readonly siteUrl!: string;
}
