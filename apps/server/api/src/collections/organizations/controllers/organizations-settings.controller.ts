import { BrandsService } from '@api/collections/brands/services/brands.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { UpdateOrganizationSettingDto } from '@api/collections/organization-settings/dto/update-organization-setting.dto';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import { VoyagerOrgModelsService } from '@api/collections/organization-settings/services/voyager-org-models.service';
import { ORGANIZATION_ONBOARDING_FINISHED_EVENT } from '@api/collections/organizations/constants/organization-events.constants';
import { ByokProviderKeyDto } from '@api/collections/organizations/dto/byok-provider-key.dto';
import { TestOrganizationWebhookDto } from '@api/collections/organizations/dto/test-organization-webhook.dto';
import type { OrganizationOnboardingFinishedEvent } from '@api/collections/organizations/organization-events.types';
import { AgentPolicyOverridesService } from '@api/collections/organizations/services/agent-policy-overrides.service';
import {
  assertOrganizationSettingsPatchAllowed,
  assertPublishingQuotaPatchAllowed,
  patchesPublishingQuota,
} from '@api/collections/organizations/utils/organization-settings-patch.util';
import {
  resolveOrganizationId,
  resolveSettingsOrganizationId,
  runForOrganization,
} from '@api/collections/organizations/utils/organization-settings-scope.util';
import { serializeOrganizationSettings } from '@api/collections/organizations/utils/serialize-organization-settings.util';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import {
  AllowTargetOrganizationMembership,
  SkipRoles,
} from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  assertOwnerOrAdminWithSettingsGrant,
  SETTINGS_WRITE_ROLES,
} from '@api/helpers/utils/auth/api-key-settings-grant.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { marketplaceAccess } from '@api/marketplace-integration/marketplace-access';
import { ByokService } from '@api/services/byok/byok.service';
import { WebhookDispatchService } from '@api/services/webhook-client/webhook-client.module';
import { ApiKeyScope, ByokProvider, MemberRole } from '@genfeedai/contracts';
import type {
  IByokProviderStatus,
  IWebhookDeliveryStatus,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import {
  FleetCapabilitiesSerializer,
  SubscriptionSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Put,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';

@AutoSwagger()
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
@UseGuards(RolesGuard)
export class OrganizationsSettingsController {
  constructor(
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly publishingQuotaTiers: PublishingQuotaTierService,
    private readonly brandsService: BrandsService,
    private readonly ingredientsService: IngredientsService,
    private readonly agentPolicyOverridesService: AgentPolicyOverridesService,
    private readonly defaultModelFields: DefaultModelFieldsService,
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly byokService: ByokService,
    private readonly voyagerOrgModels: VoyagerOrgModelsService,
    private readonly webhookDispatchService: WebhookDispatchService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly eventEmitter: EventEmitter2,
    private readonly roles: RolesGuard,
    readonly _loggerService: LoggerService,
  ) {}

  /**
   * Organization settings ship inside the cached `/auth/bootstrap` payload
   * (30s Redis snapshot per user and organization). Every settings write must
   * drop that organization's snapshots, or the next bootstrap read serves the
   * pre-write settings (#5416).
   */
  private async invalidateBootstrapSnapshots(
    organizationId: string,
  ): Promise<void> {
    await this.accessBootstrapCacheService.invalidateForOrganization(
      organizationId,
    );
  }

  private async validateDefaultAvatarIngredient(
    organizationId: string,
    defaultAvatarIngredientId?: string | null,
  ): Promise<void> {
    if (defaultAvatarIngredientId == null) {
      return;
    }

    const avatarIngredient = await this.ingredientsService.findAvatarImageById(
      defaultAvatarIngredientId,
      organizationId,
    );

    if (!avatarIngredient) {
      throw new BadRequestException(
        'Default avatar must reference an avatar image ingredient in this organization',
      );
    }
  }

  @Get(':organizationId/settings')
  // No @SetMetadata = available to all organization members (guard checks membership)
  @AllowTargetOrganizationMembership()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getSettings(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
  ): Promise<JsonApiSingleResponse> {
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
    });
    const ensuredData = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) => {
        const sessionOrganizationId =
          req.context?.organizationId || req.user?.organizationId;
        const data =
          orgId === sessionOrganizationId
            ? await this.organizationSettingsService.ensureForOrganization(
                orgId,
                { includePaidHint: true },
              )
            : await this.organizationSettingsService.findOne(
                { organizationId: orgId },
                [],
                { includePaidHint: true },
              );
        if (!data) {
          returnNotFound('Organization settings', orgId);
        }
        return data;
      },
    );

    return serializeOrganizationSettings(req, ensuredData);
  }

  @Patch(':organizationId/settings')
  @RequiredScopes(ApiKeyScope.ADMIN, ApiKeyScope.ORGANIZATION_SETTINGS_WRITE)
  // The owner or admin check runs in the handler: a connection that carries
  // the organization settings scope is judged on live membership, not on the
  // role cap an API key without `admin` gets.
  @SkipRoles()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateSettings(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Body() settingsDto: UpdateOrganizationSettingDto,
  ): Promise<JsonApiSingleResponse> {
    await assertOwnerOrAdminWithSettingsGrant(
      this.roles,
      req,
      ApiKeyScope.ORGANIZATION_SETTINGS_WRITE,
      {
        allowTargetOrganizationMembership: true,
        targetOrganizationId: organizationId,
      },
    );
    const isSuperAdmin = getIsSuperAdmin(req.user, req);
    assertOrganizationSettingsPatchAllowed(settingsDto, isSuperAdmin);
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });

    const data = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) => {
        // The general settings guard also admits platform administrators.
        // Spending permission always needs a live role in this workspace.
        if (settingsDto.isMarketplaceMemberPurchaseEnabled !== undefined) {
          const access = await marketplaceAccess(
            this.organizationSettingsService.prisma,
            orgId,
            req.user?.userId || req.user?.id || '',
          );
          if (!access.canManage)
            throw new ForbiddenException('Workspace owner or admin required');
        }
        if (patchesPublishingQuota(settingsDto)) {
          assertPublishingQuotaPatchAllowed(
            settingsDto,
            await this.publishingQuotaTiers.resolve(orgId),
            isSuperAdmin,
          );
        }

        await this.validateDefaultAvatarIngredient(
          orgId,
          settingsDto.defaultAvatarIngredientId?.toString(),
        );

        const organizationSettings =
          await this.organizationSettingsService.ensureForOrganization(orgId);

        const { modelChanges, ...settingsFields } =
          this.agentPolicyOverridesService.normalizeOverrides(settingsDto);

        // An agent model override in the same save is checked on the enabled set
        // the model changes produce.
        const models = await this.organizationSettingsService.prepareModelSave(
          organizationSettings,
          modelChanges,
        );
        await this.agentPolicyOverridesService.validateOverrides(
          organizationSettings,
          settingsFields,
          models.enabledModelIds,
        );
        await this.defaultModelFields.validate({
          changes: settingsFields,
          organizationId: orgId,
          stored: organizationSettings,
        });
        const patched =
          await this.organizationSettingsService.patchWithModelOverrides(
            organizationSettings.id,
            settingsFields,
            models.overrides,
          );
        return { ...patched, enabledModelIds: models.enabledModelIds };
      },
    );
    // `isFirstLogin: false` is the classic onboarding skip (REST audit #1354).
    const actorUserId = req.user?.userId || req.user?.id;
    if (settingsDto.isFirstLogin === false && actorUserId) {
      const event: OrganizationOnboardingFinishedEvent = {
        organizationId: resolvedOrganizationId,
        outcome: 'skipped',
        userId: actorUserId,
      };
      await this.eventEmitter.emitAsync(
        ORGANIZATION_ONBOARDING_FINISHED_EVENT,
        event,
      );
    }
    await this.invalidateBootstrapSnapshots(resolvedOrganizationId);

    return serializeOrganizationSettings(req, data);
  }

  @Post(':organizationId/settings/webhooks/test')
  @AllowTargetOrganizationMembership()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async testWebhookDelivery(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Body() body: TestOrganizationWebhookDto,
  ): Promise<{ data: IWebhookDeliveryStatus }> {
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    // sendTestDelivery records the queued delivery status on the settings row.
    const data = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) =>
        await this.webhookDispatchService.sendTestDelivery({
          event: body.event,
          organizationId: orgId,
        }),
    );
    await this.invalidateBootstrapSnapshots(resolvedOrganizationId);

    return { data };
  }

  @AssignedBrandsOnly('content')
  @Get(':organizationId/brands/:brandId/fleet-capabilities')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getFleetCapabilities(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Param('brandId') brandId: string,
  ): Promise<JsonApiSingleResponse> {
    const resolvedOrganizationId = resolveOrganizationId(req, organizationId);
    const brandSettings = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) =>
        await this.brandsService.findOne(
          { id: brandId, organizationId: orgId, isDeleted: false },
          'none',
        ),
    );

    if (!brandSettings) {
      return returnNotFound('Brand', brandId);
    }

    return serializeSingle(req, FleetCapabilitiesSerializer, {
      brandEnabled: Boolean(brandSettings.isFleetEnabled),
      brandId,
      id: `fleet-capabilities:${resolvedOrganizationId}:${brandId}`,
      organizationId: resolvedOrganizationId,
    });
  }

  @Get(':organizationId/subscription')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOneSubscription(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
  ): Promise<JsonApiSingleResponse> {
    const resolvedOrganizationId = resolveOrganizationId(req, organizationId);
    const data = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) =>
        await this.subscriptionsService.findOne({
          organizationId: orgId,
          isDeleted: false,
        }),
    );

    return serializeSingle(req, SubscriptionSerializer, data);
  }

  @Get(':organizationId/settings/byok')
  @AllowTargetOrganizationMembership()
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getByokAllProviders(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
  ): Promise<IByokProviderStatus[]> {
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    return runForOrganization(
      resolvedOrganizationId,
      async (orgId) => await this.byokService.getStatus(orgId),
    );
  }

  @Get(':organizationId/settings/byok/:provider')
  @AllowTargetOrganizationMembership()
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @ApiParam({ enum: ByokProvider, name: 'provider', type: String })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getByokProviderStatus(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Param('provider', new ParseEnumPipe(ByokProvider)) provider: ByokProvider,
  ): Promise<IByokProviderStatus> {
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    const statuses = await runForOrganization(
      resolvedOrganizationId,
      async (orgId) => await this.byokService.getStatus(orgId),
    );
    const status = statuses.find((s) => s.provider === provider);

    if (!status) {
      throw new BadRequestException(`Unknown provider: ${provider}`);
    }

    return status;
  }

  @Post(':organizationId/settings/byok/:provider/validate')
  @AllowTargetOrganizationMembership()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @ApiParam({ enum: ByokProvider, name: 'provider', type: String })
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async validateByokProviderKey(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Param('provider', new ParseEnumPipe(ByokProvider)) provider: ByokProvider,
    @Body() body: ByokProviderKeyDto,
  ): Promise<{ isValid: boolean; error?: string }> {
    await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    const trimmedApiKey = body.apiKey?.trim();
    if (!trimmedApiKey) {
      return { error: 'API key is required', isValid: false };
    }

    return this.byokService.validateKey(
      provider,
      trimmedApiKey,
      body.apiSecret?.trim(),
    );
  }

  @Put(':organizationId/settings/byok/:provider')
  @AllowTargetOrganizationMembership()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @ApiParam({ enum: ByokProvider, name: 'provider', type: String })
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async saveByokProviderKey(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Param('provider', new ParseEnumPipe(ByokProvider)) provider: ByokProvider,
    @Body() body: ByokProviderKeyDto,
  ): Promise<{ isSuccess: boolean }> {
    const trimmedApiKey = body.apiKey?.trim();
    if (!trimmedApiKey) {
      throw new BadRequestException('API key is required');
    }

    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    await runForOrganization(resolvedOrganizationId, async (orgId) => {
      await this.byokService.saveKey(
        orgId,
        provider,
        trimmedApiKey,
        body.apiSecret?.trim(),
      );
      await this.voyagerOrgModels.onKeySaved(orgId, provider, trimmedApiKey);
    });
    await this.invalidateBootstrapSnapshots(resolvedOrganizationId);

    return { isSuccess: true };
  }

  @Delete(':organizationId/settings/byok/:provider')
  @AllowTargetOrganizationMembership()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.OWNER, MemberRole.ADMIN])
  @ApiParam({ enum: ByokProvider, name: 'provider', type: String })
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async removeByokProviderKey(
    @Req() req: RequestWithContext,
    @Param('organizationId') organizationId: string,
    @Param('provider', new ParseEnumPipe(ByokProvider)) provider: ByokProvider,
  ): Promise<{ isSuccess: boolean }> {
    const resolvedOrganizationId = await resolveSettingsOrganizationId({
      request: req,
      organizationId,
      roles: this.roles,
      requiredRoles: SETTINGS_WRITE_ROLES,
    });
    await runForOrganization(resolvedOrganizationId, async (orgId) => {
      await this.byokService.removeKey(orgId, provider);
      await this.voyagerOrgModels.onKeyRemoved(orgId, provider);
    });
    await this.invalidateBootstrapSnapshots(resolvedOrganizationId);

    return { isSuccess: true };
  }
}
