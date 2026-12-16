import { ApiProperty } from '@nestjs/swagger';
import { IsUrl, MaxLength } from 'class-validator';

export class LinkPreviewQueryDto {
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  @ApiProperty({
    description: 'The link whose title, description and image to read',
    example: 'https://example.com/article',
    required: true,
  })
  readonly url!: string;
}
