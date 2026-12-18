import { publicToolDailyLimit } from '@api/endpoints/public/constants/public-tool-daily-limits.constant';
import { GuestImageService } from '@api/endpoints/public/services/guest-image.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { Public } from '@libs/decorators/public.decorator';
import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { IsBase64, IsString, Length, Matches } from 'class-validator';

const hasText = /\S/;
export class GuestImageDto {
  @IsBase64() @Length(32, 8192) deviceToken!: string;
  @IsString() @Length(1, 1000) @Matches(hasText) prompt!: string;
}
@AutoSwagger()
@Controller('public/guest-images')
export class GuestImageController {
  constructor(private readonly service: GuestImageService) {}
  @Post()
  @Public()
  // The trial changes only this device's redemption state, never a workspace.
  @AnyMemberWrite()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit([
    { limit: 5, scope: 'ip', windowMs: 3600000 },
    publicToolDailyLimit(100, 'image trial'),
  ])
  generate(@Body() body: GuestImageDto) {
    return this.service.generate(body.deviceToken, body.prompt.trim());
  }
}
