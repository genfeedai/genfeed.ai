import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { EventOrdersQueryDto } from '@api/endpoints/admin/event-orders/dto/event-orders-query.dto';
import { EventOrdersReportService } from '@api/endpoints/admin/event-orders/event-orders-report.service';
import { resolvePageWindow } from '@api/helpers/dto/pagination-query.dto';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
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

@ApiTags('Admin / Event orders')
@Controller('admin/event-orders')
// Super-admin only, no IP allowlist: the back-office service reads this from its
// own API, whose address is not the operator's.
@UseGuards(SuperAdminGuard)
export class EventOrdersReportController {
  constructor(private readonly reportService: EventOrdersReportService) {}

  @Get()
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
    return serializeSingle(request, EventOrdersReportSerializer, report);
  }
}
