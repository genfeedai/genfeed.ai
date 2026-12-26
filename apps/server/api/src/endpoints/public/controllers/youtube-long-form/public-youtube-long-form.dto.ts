import { PublicToolSourceDto } from '@api/endpoints/public/controllers/tool-uploads/public-tool-uploads.dto';
import { PUBLIC_YOUTUBE_LONG_FORM_OUTPUT_TYPES } from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString } from 'class-validator';

export class CreatePublicYoutubeLongFormDto extends PublicToolSourceDto {
  @ApiProperty({
    enum: PUBLIC_YOUTUBE_LONG_FORM_OUTPUT_TYPES,
    example: 'linkedin-article',
  })
  @IsString()
  @IsIn(PUBLIC_YOUTUBE_LONG_FORM_OUTPUT_TYPES)
  readonly outputType!: (typeof PUBLIC_YOUTUBE_LONG_FORM_OUTPUT_TYPES)[number];
}
