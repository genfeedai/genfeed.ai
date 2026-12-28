import { EventOrdersQueryDto } from '@api/endpoints/admin/event-orders/dto/event-orders-query.dto';
import { EventOrdersReportService } from '@api/endpoints/admin/event-orders/event-orders-report.service';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { resolvePageWindow } from '@api/helpers/dto/pagination-query.dto';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { EventOrdersReportSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** The report is one resource; JSON:API needs it to carry an id. */
const EVENT_ORDERS_REPORT_ID = 'event-orders-report';

@ApiTags('Admin / Event orders')
@Controller('admin/event-orders')
// The reviewed admin gate: platform super-admin from an address on
// `ADMIN_ALLOWED_IPS`, like the organization credits route the back-office
// service already calls.
@UseGuards(AdminAccessGuard)
@WithoutBrandLimit('platform-operator')
export class EventOrdersReportController {
  constructor(private readonly reportService: EventOrdersReportService) {}

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Read-only list of paid event orders with the buyer, ad tags, revenue, provider cost and what the buyer did in Genfeed since',
  })
  async getReport(
    @Req() request: Request,
    @Query() query: EventOrdersQueryDto,
  ) {
    const since = query.since ? new Date(query.since) : undefined;
    if (since && Number.isNaN(since.getTime())) {
      throw new BadRequestException('since must be an ISO date');
    }

    const report = await this.reportService.getReport(
      resolvePageWindow(query),
      { since, slug: query.slug },
    );
    return serializeSingle(request, EventOrdersReportSerializer, {
      ...report,
      id: EVENT_ORDERS_REPORT_ID,
    });
  }
}
