import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { McpOperatorAccess } from '@api/endpoints/admin/guards/mcp-operator-access.decorator';
import { OrganizationsReportQueryDto } from '@api/endpoints/admin/organizations-report/dto/organizations-report-query.dto';
import { OrganizationsReportService } from '@api/endpoints/admin/organizations-report/organizations-report.service';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { resolvePageWindow } from '@api/helpers/dto/pagination-query.dto';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { OrganizationsReportSerializer } from '@genfeedai/serializers';
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Organizations')
@Controller('admin/organizations')
@UseGuards(AdminAccessGuard)
@WithoutBrandLimit('platform-operator')
export class OrganizationsReportController {
  constructor(private readonly reportService: OrganizationsReportService) {}

  @McpOperatorAccess()
  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Read-only list of every organization with owner, tier, category and member count',
  })
  async getReport(
    @Req() request: Request,
    @Query() query: OrganizationsReportQueryDto,
  ) {
    const report = await this.reportService.getReport(
      resolvePageWindow(query),
      query.includeDeleted === true,
    );
    return serializeSingle(request, OrganizationsReportSerializer, report);
  }
}
