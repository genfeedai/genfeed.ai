import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { OutputQualityQueryDto } from '@api/endpoints/admin/output-quality/dto/output-quality-query.dto';
import { OutputQualityService } from '@api/endpoints/admin/output-quality/output-quality.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { OutputQualitySerializer } from '@genfeedai/serializers';
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Output quality')
@Controller('admin/output-quality')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class OutputQualityController {
  constructor(private readonly outputQuality: OutputQualityService) {}

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Read-only: weekly shares of results approved without edits, made again, or failed by the automatic check, and credits per approved post',
  })
  async getReport(
    @Req() request: Request,
    @Query() query: OutputQualityQueryDto,
  ) {
    return serializeSingle(
      request,
      OutputQualitySerializer,
      await this.outputQuality.getReport(query.days),
    );
  }
}
