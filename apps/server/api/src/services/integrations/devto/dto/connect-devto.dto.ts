import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class ConnectDevtoDto {
  @ApiProperty({ description: 'dev.to API key to verify and store' })
  @IsString()
  readonly apiKey!: string;

  @ApiProperty({ description: 'Brand that owns the connected dev.to account' })
  @IsString()
  readonly brandId!: string;
}
