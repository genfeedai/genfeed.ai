import { PublicToolUploadService } from '@api/collections/workflows/services/public-tool-upload.service';
import {
  PUBLIC_TOOL_UPLOAD_DAILY_RUNS,
  publicToolDailyLimit,
} from '@api/endpoints/public/constants/public-tool-daily-limits.constant';
import { CreatePublicToolUploadDto } from '@api/endpoints/public/controllers/tool-uploads/public-tool-uploads.dto';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { PublicToolUploadSerializer } from '@genfeedai/serializers';
import { Public } from '@libs/decorators/public.decorator';
import { Body, Controller, Header, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('public/tool-uploads')
export class PublicToolUploadsController {
  constructor(private readonly uploads: PublicToolUploadService) {}

  @Post()
  @Public()
  @AnyMemberWrite()
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @RateLimit([
    { limit: 6, scope: 'ip', windowMs: 60 * 60 * 1000 },
    publicToolDailyLimit(PUBLIC_TOOL_UPLOAD_DAILY_RUNS, 'video upload'),
  ])
  async create(
    @Req() request: Request,
    @Body() dto: CreatePublicToolUploadDto,
  ): Promise<JsonApiSingleResponse> {
    return serializeSingle(
      request,
      PublicToolUploadSerializer,
      await this.uploads.prepare(dto),
    );
  }
}
