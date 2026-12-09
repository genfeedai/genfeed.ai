import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadEventPhotoDto {
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  readonly turnstileToken?: string;
}
