import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AdOptimizationAuditLogsService } from '@api/collections/ad-optimization-audit-logs/services/ad-optimization-audit-logs.service';
import { AdOptimizationConfigsService } from '@api/collections/ad-optimization-configs/services/ad-optimization-configs.service';
import type {
  AdOptimizationRecommendationDocument,
  RecommendationStatus,
  RecommendationType,
} from '@api/collections/ad-optimization-recommendations/schemas/ad-optimization-recommendation.schema';
import { AdOptimizationRecommendationsService } from '@api/collections/ad-optimization-recommendations/services/ad-optimization-recommendations.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { extractRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  MetaAdsOptimizationConfigDto,
  MetaAdsReviewRecommendationDto,
} from '@api/services/integrations/meta-ads/dto/meta-ads-automation.dto';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import {
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@Controller('services/meta-ads/optimization')
@UseGuards(RolesGuard)
export class MetaAdsOptimizationController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly recommendationsService: AdOptimizationRecommendationsService,
    private readonly configsService: AdOptimizationConfigsService,
    private readonly auditLogsService: AdOptimizationAuditLogsService,
    private readonly metaAdsService: MetaAdsService,
    private readonly credentialsService: CredentialsService,
  ) {}

  @AssignedBrandsOnly()
  @TenantReadPolicy('selected')
  @Get('recommendations')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  async listRecommendations(
    @CurrentUser() user: User,
    @Query('status') status?: RecommendationStatus,
    @Query('type') type?: RecommendationType,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    this.assertWholeOrganization(user);
    const readScope = resolveTenantReadScope(user);
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ctx = {
      ...extractRequestContext(user),
      organizationId: readScope.organizationId,
      brandId: readScope.brandId ?? '',
    };

    return this.recommendationsService.findByOrganization(ctx.organizationId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      recommendationType: type,
      status,
    });
  }

  @Patch('recommendations/:id')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateRecommendation(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: MetaAdsReviewRecommendationDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(
      `${url} started, status: ${body.status}${
        body.reason ? `, reason: ${body.reason}` : ''
      }`,
    );

    const ctx = extractRequestContext(user);
    const rec = await this.recommendationsService.patchReviewStatus(
      id,
      ctx.organizationId,
      body.status,
      body.reason,
    );

    if (!rec) {
      throw new NotFoundException('Recommendation', id);
    }

    return rec;
  }

  @Post('recommendations/:id/execute')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async executeRecommendation(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ctx = extractRequestContext(user);
    const rec = (await this.recommendationsService.findById(
      id,
      ctx.organizationId,
    )) as AdOptimizationRecommendationDocument | null;

    if (!rec) {
      throw new NotFoundException('Recommendation', id);
    }

    if (rec.status !== 'approved') {
      throw new BadRequestException(
        `Recommendation must be approved before execution. Current status: ${rec.status}`,
      );
    }

    if (!rec.entityId) {
      throw new BadRequestException(
        `Recommendation ${id} is missing an entityId`,
      );
    }

    const accessToken = await this.getAccessTokenFromCredential(user);

    switch (rec.recommendationType) {
      case 'pause':
        if (rec.entityType === 'campaign') {
          await this.metaAdsService.pauseCampaign(accessToken, rec.entityId);
        } else {
          await this.metaAdsService.pauseAd(accessToken, rec.entityId);
        }
        break;

      case 'budget_increase': {
        const suggestedAction = rec.suggestedAction || {};
        const increasePct = suggestedAction.budgetIncreasePct || 20;
        const maxBudget = suggestedAction.maxDailyBudget || 500;
        const currentSpend = rec.metrics?.spend || 0;
        const daysInWindow = 7;
        const estimatedDailyBudget =
          daysInWindow > 0 ? currentSpend / daysInWindow : 0;
        const newBudget = Math.min(
          estimatedDailyBudget * (1 + increasePct / 100),
          maxBudget,
        );

        await this.metaAdsService.updateCampaignBudget(
          accessToken,
          rec.entityId,
          newBudget,
        );
        break;
      }

      case 'audience_expand':
        await this.metaAdsService.updateAdSet(accessToken, rec.entityId, {});
        break;

      case 'promote':
        this.loggerService.log(
          `${url} promote action for ${rec.entityId} is informational only`,
        );
        break;

      default:
        throw new BadRequestException(
          `Unknown recommendation type: ${rec.recommendationType}`,
        );
    }

    await this.recommendationsService.markExecuted(id, ctx.organizationId);

    return { success: true };
  }

  // Config

  @AssignedBrandsOnly()
  @TenantReadPolicy('selected')
  @Get('config')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  async getConfig(@CurrentUser() user: User) {
    this.assertWholeOrganization(user);
    const readScope = resolveTenantReadScope(user);
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ctx = {
      ...extractRequestContext(user),
      organizationId: readScope.organizationId,
      brandId: readScope.brandId ?? '',
    };
    const config = await this.configsService.findByOrganization(
      ctx.organizationId,
    );

    return config || { isEnabled: false };
  }

  @Patch('config')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateConfig(
    @CurrentUser() user: User,
    @Body() body: MetaAdsOptimizationConfigDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ctx = extractRequestContext(user);

    return this.configsService.upsert(ctx.organizationId, { ...body });
  }

  // Audit Logs

  @AssignedBrandsOnly()
  @TenantReadPolicy('selected')
  @Get('audit-logs')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  async listAuditLogs(
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    this.assertWholeOrganization(user);
    const readScope = resolveTenantReadScope(user);
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ctx = {
      ...extractRequestContext(user),
      organizationId: readScope.organizationId,
      brandId: readScope.brandId ?? '',
    };

    return this.auditLogsService.findByOrganization(ctx.organizationId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  // Private Helpers

  /**
   * These records belong to the organization and name no brand, so a caller
   * limited to some brands (a member or an API key) cannot be shown a part.
   */
  private assertWholeOrganization(user: User): void {
    if (user.allowedBrandIds) {
      throw new ForbiddenException(
        'Ad optimization covers the whole organization. It is not available with access to certain brands only.',
      );
    }
  }

  private async getAccessTokenFromCredential(user: User): Promise<string> {
    const organizationId = user.organizationId as string;
    const userId = (user.userId ?? user.id) as string;

    const credential = await this.credentialsService.findOneSelect(
      {
        isConnected: true,
        organizationId: organizationId,
        platform: CredentialPlatform.FACEBOOK,
        userId: userId,
        ...brandRestrictionWhere(user),
      },
      { accessToken: true },
    );

    if (!credential?.accessToken) {
      throw new NotFoundException({
        message:
          'Facebook credential not found. Please connect your Facebook account first.',
      });
    }

    return EncryptionUtil.decrypt(credential.accessToken);
  }
}
