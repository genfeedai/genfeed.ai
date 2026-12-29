import { PUBLIC_TOOL_UPLOAD_MAX_BYTES } from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';

export const PUBLIC_TOOL_UPLOAD_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class CreatePublicToolUploadDto {
  @ApiProperty({ example: 'video/mp4', maxLength: 128 })
  @IsString()
  @Length(1, 128)
  readonly contentType!: string;

  @ApiProperty({ example: 'interview.mp4', maxLength: 200 })
  @IsString()
  @Length(1, 200)
  readonly filename!: string;

  @ApiProperty({
    description: 'Exact file size in bytes.',
    maximum: PUBLIC_TOOL_UPLOAD_MAX_BYTES,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  @Max(PUBLIC_TOOL_UPLOAD_MAX_BYTES)
  readonly sizeBytes!: number;
}

/** A free tool run on a video the visitor uploaded first. */
export class PublicToolSourceDto {
  @ApiProperty({
    description: 'Token returned by POST /public/tool-uploads.',
  })
  @IsString()
  @Matches(PUBLIC_TOOL_UPLOAD_TOKEN_PATTERN)
  readonly uploadToken!: string;
}
