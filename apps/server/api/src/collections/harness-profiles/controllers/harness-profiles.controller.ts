import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { assertOrganizationBrand } from '@api/authorization/brand-access/assert-organization-brand.util';
import {
  ProposeBrandRulesDto,
  SaveBrandRulesDto,
} from '@api/collections/harness-profiles/dto/brand-rules.dto';
import { PromoteWinnersDto } from '@api/collections/harness-profiles/dto/promote-winners.dto';
import { RollbackHarnessProfileDto } from '@api/collections/harness-profiles/dto/rollback-harness-profile.dto';
import { UpdateHarnessProfileDto } from '@api/collections/harness-profiles/dto/update-harness-profile.dto';
import { UpsertHarnessProfileDto } from '@api/collections/harness-profiles/dto/upsert-harness-profile.dto';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { deriveBrandRuleProposals } from '@api/collections/harness-profiles/utils/brand-rule-proposals.util';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { ApiKeyScope, WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { HarnessProfileRevisionSource } from '@genfeedai/prisma';
import {
  HarnessProfileRevisionSerializer,
  HarnessProfileSerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Harness Profiles')
@Controller('harness-profiles')
export class HarnessProfilesController {
  constructor(
    private readonly harnessProfilesService: HarnessProfilesService,
    private readonly prisma: PrismaService,
    @Optional()
    private readonly systemWorkflowRunner?: SystemWorkflowRunnerService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findForBrand(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('brandId') brandId: string,
    @Query('isActive') isActive?: string,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    if (!brandId?.trim()) {
      throw new BadRequestException('brandId query parameter is required');
    }

    const docs = await this.harnessProfilesService.findForBrand(
      organization,
      brandId,
      { isActive: isActive ? isActive === 'true' : undefined },
    );

    return serializeCollection(request, HarnessProfileSerializer, { docs });
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: UpsertHarnessProfileDto,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    const profile = await this.harnessProfilesService.create(
      dto,
      organization,
      userId,
      {},
      { actorUserId: userId, source: HarnessProfileRevisionSource.USER_EDIT },
    );

    return serializeSingle(request, HarnessProfileSerializer, profile);
  }

  /**
   * Short brand rules suggested by a correction: an edit to generated text, or
   * the reason a draft was rejected. Saves nothing; the user accepts a rule
   * through `POST /harness-profiles/rules`.
   */
  @Post('rule-proposals')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  proposeRules(@Body() dto: ProposeBrandRulesDto) {
    return {
      proposals: deriveBrandRuleProposals({
        edited: dto.edited === undefined ? undefined : htmlToText(dto.edited),
        original:
          dto.original === undefined ? undefined : htmlToText(dto.original),
        reason: dto.reason,
      }),
    };
  }

  /** Saves the rules the user accepted to the brand's content rules. */
  @Post('rules')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async saveRules(@CurrentUser() user: User, @Body() dto: SaveBrandRulesDto) {
    const { added, profile } =
      await this.harnessProfilesService.saveAcceptedRules({
        brandId: dto.brandId,
        organizationId: user.organizationId,
        rules: dto.rules,
        userId: user.userId ?? user.id,
      });

    return { added, guardrails: profile.guardrails, profileId: profile.id };
  }

  /**
   * Promote this week's top-performing posts into the brand's harness
   * performance-winners context base (structured entries, not a RAG product).
   * The endpoint is an entry surface only: discovery and promotion run as the
   * immutable `harness.winners.promote.brand` system workflow.
   */
  @Post('promote-winners')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async promoteWinners(
    @CurrentUser() user: User,
    @Body() dto: PromoteWinnersDto,
  ) {
    const organization = user.organizationId;
    if (!dto.brandId?.trim()) {
      throw new BadRequestException('brandId is required');
    }
    await assertOrganizationBrand(this.prisma, organization, dto.brandId);

    const runner = this.resolveSystemWorkflowRunner();
    if (!runner) {
      throw new ServiceUnavailableException(
        'Harness winner promotion is unavailable',
      );
    }
    const { result } = await runner.runWorkflow<{
      brandId?: string;
      promoted: number;
      skipped: number;
      status: string;
    }>({
      actionType: AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS_BRAND,
      canonicalId: AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS_BRAND,
      inputValues: {
        item: dto.brandId,
        ...(dto.limit === undefined ? {} : { limit: dto.limit }),
        organizationId: organization,
        ...(dto.platform ? { platform: dto.platform } : {}),
      },
      organizationId: organization,
      source: 'api:harness-profiles.promote-winners',
      trigger: WorkflowExecutionTrigger.API,
      userId: user.userId ?? user.id,
    });
    return result;
  }

  private resolveSystemWorkflowRunner():
    | SystemWorkflowRunnerService
    | undefined {
    if (this.systemWorkflowRunner) {
      return this.systemWorkflowRunner;
    }
    return resolveOptionalProvider(this.moduleRef, SystemWorkflowRunnerService);
  }

  @Patch(':profileId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('profileId') profileId: string,
    @Body() dto: UpdateHarnessProfileDto,
  ) {
    const organization = user.organizationId;
    const profile = await this.harnessProfilesService.update(
      profileId,
      dto,
      organization,
      {},
      {
        actorUserId: user.userId ?? user.id,
        source: HarnessProfileRevisionSource.USER_EDIT,
      },
    );

    return serializeSingle(request, HarnessProfileSerializer, profile);
  }

  /** The profile's history, newest first. */
  @TenantReadPolicy('selected')
  @Get(':profileId/revisions')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async listRevisions(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('profileId') profileId: string,
  ) {
    const docs = await this.harnessProfilesService.listRevisions(
      profileId,
      resolveTenantReadScope(user).organizationId,
    );

    return serializeCollection(request, HarnessProfileRevisionSerializer, {
      docs,
    });
  }

  /** Restores an earlier revision as a new one; the next generation uses it. */
  @Post(':profileId/rollback')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async rollback(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('profileId') profileId: string,
    @Body() dto: RollbackHarnessProfileDto,
  ) {
    const profile = await this.harnessProfilesService.rollback(
      profileId,
      dto.version,
      user.organizationId,
      user.userId ?? user.id,
    );

    return serializeSingle(request, HarnessProfileSerializer, profile);
  }

  @Delete(':profileId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @CurrentUser() user: User,
    @Param('profileId') profileId: string,
  ) {
    const organization = user.organizationId;
    await this.harnessProfilesService.remove(
      profileId,
      organization,
      user.userId ?? user.id,
    );
    return { message: 'Harness profile deleted successfully' };
  }
}
