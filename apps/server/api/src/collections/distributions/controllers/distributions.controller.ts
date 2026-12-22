import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateDistributionDto } from '@api/collections/distributions/dto/create-distribution.dto';
import { QueryDistributionDto } from '@api/collections/distributions/dto/query-distribution.dto';
import { DistributionsService } from '@api/collections/distributions/services/distributions.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { TelegramDistributionService } from '@api/services/distribution/telegram/telegram-distribution.service';
import { ApiKeyScope, DistributionPlatform } from '@genfeedai/contracts';
import { DistributionSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Distributions')
@OrganizationModule('publishing')
@Controller('distributions')
export class DistributionsController {
  constructor(
    private readonly distributionsService: DistributionsService,
    private readonly telegramDistributionService: TelegramDistributionService,
  ) {}

  /**
   * Create a distribution. Dispatches to the platform-specific send/schedule
   * logic based on `platform`; `scheduledAt` present -> schedule, absent -> immediate send.
   *
   * POST /distributions
   */
  @AssignedBrandsOnly()
  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(@Body() dto: CreateDistributionDto, @CurrentUser() user: User) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;

    switch (dto.platform) {
      case DistributionPlatform.TELEGRAM: {
        const options = {
          allowedBrandIds: user.allowedBrandIds,
          brandId: dto.brandId,
          caption: dto.caption,
          contentType: dto.contentType,
          credentialId: dto.credentialId,
          mediaUrl: dto.mediaUrl,
          organizationId: organization,
          text: dto.text,
          userId,
        };

        return dto.scheduledAt
          ? await this.telegramDistributionService.schedule({
              ...options,
              scheduledAt: new Date(dto.scheduledAt),
            })
          : await this.telegramDistributionService.sendImmediate(options);
      }

      default:
        throw new BadRequestException(
          `Unsupported distribution platform: ${dto.platform}`,
        );
    }
  }

  /**
   * List distributions with optional platform filter
   *
   * GET /distributions?platform=telegram&status=published
   */
  @TenantReadPolicy('selected')
  @Get()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async list(
    @Req() req: Request,
    @Query() query: QueryDistributionDto,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const page = query.page ? Number.parseInt(query.page, 10) : 1;
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 20;

    const data = await this.distributionsService.findByOrganization(
      organization,
      {
        platform: query.platform,
        status: query.status,
      },
      page,
      limit,
      brandRestrictionWhere(user),
    );

    return serializeCollection(req, DistributionSerializer, data);
  }

  /**
   * Get a single distribution
   *
   * GET /distributions/:id
   */
  @TenantReadPolicy('selected')
  @Get(':id')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;

    const data = await this.distributionsService.findOneByOrganization(
      id,
      organization,
      brandRestrictionWhere(user),
    );

    return serializeSingle(req, DistributionSerializer, data);
  }

  /**
   * Cancel a scheduled distribution
   *
   * DELETE /distributions/:id
   */
  @AssignedBrandsOnly()
  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async cancel(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;

    const data = await this.distributionsService.cancelScheduled(
      id,
      organization,
      brandRestrictionWhere(user),
    );

    return serializeSingle(req, DistributionSerializer, data);
  }
}
