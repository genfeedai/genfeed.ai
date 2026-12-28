import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { OrganizationAppsReportService } from '@api/endpoints/admin/organization-apps-report/organization-apps-report.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import {
  PaginationQueryDto,
  resolvePageWindow,
} from '@api/helpers/dto/pagination-query.dto';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { OrganizationAppsReportSerializer } from '@genfeedai/serializers';
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Organization Apps')
@Controller('admin/organization-apps')
@UseGuards(AdminAccessGuard)
@WithoutBrandLimit('platform-operator')
export class OrganizationAppsReportController {
  constructor(private readonly reportService: OrganizationAppsReportService) {}

  @McpOperatorAccess()
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Read-only report of the apps each organization sees, with release flags and per-organization switches',
  })
  async getReport(@Req() request: Request, @Query() query: PaginationQueryDto) {
    const report = await this.reportService.getReport(resolvePageWindow(query));
    return serializeSingle(request, OrganizationAppsReportSerializer, report);
  }
}
