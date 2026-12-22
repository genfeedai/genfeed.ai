import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { resolveOwnedAnalyticsTenantScope } from '@api/endpoints/analytics/analytics-tenant-scope';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { DailyCoachSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Header,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsString } from 'class-validator';
import type { Request } from 'express';
import { DailyCoachService } from './daily-coach.service';

class BriefQuery {
  @IsEntityId() brandId!: string;
}
class BriefSchedule extends BriefQuery {
  @IsBoolean() isEnabled!: boolean;
  @IsString() timezone!: string;
  @IsString() localTime!: string;
}
@AutoSwagger()
@OrganizationModule('analytics')
@AssignedBrandsOnly()
@Controller('analytics')
@UseGuards(RolesGuard)
export class DailyCoachController {
  constructor(private readonly coach: DailyCoachService) {}
  @Get('daily-brief')
  @Header('Cache-Control', 'private, no-store')
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Query() query: BriefQuery,
  ) {
    const organizationId = resolveOwnedAnalyticsTenantScope(user, req);
    const data = await this.coach.read(
      { ...user, organizationId },
      query.brandId,
    );
    return serializeSingle(req, DailyCoachSerializer, {
      ...data,
      id: query.brandId,
    });
  }
  @AnyMemberWrite()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Patch('daily-brief')
  async save(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Body() body: BriefSchedule,
  ) {
    const organizationId = resolveOwnedAnalyticsTenantScope(user, req);
    const data = await this.coach.save(
      { ...user, organizationId },
      body.brandId,
      body,
    );
    return serializeSingle(req, DailyCoachSerializer, {
      ...data,
      id: body.brandId,
    });
  }
}
