import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { LearningMutationDto } from '@api/collections/content-learning/dto/learning-control.dto';
import { LearningDatasetDto } from '@api/collections/content-learning/dto/learning-dataset.dto';
import {
  LearningPilotPreregisterDto,
  LearningPilotStopDto,
} from '@api/collections/content-learning/dto/learning-pilot.dto';
import { LearningPilotTenantQueryDto } from '@api/collections/content-learning/dto/learning-pilot-query.dto';
import { LearningPromptSlotOutcomeDto } from '@api/collections/content-learning/dto/learning-prompt-slot-outcome.dto';
import { LearningQueryDto } from '@api/collections/content-learning/dto/learning-query.dto';
import {
  LearningReleaseControlDto,
  LearningReleaseDto,
} from '@api/collections/content-learning/dto/learning-release.dto';
import {
  LearningRunControlDto,
  LearningRunDto,
} from '@api/collections/content-learning/dto/learning-run.dto';
import { LearningAccountService } from '@api/collections/content-learning/services/learning-account.service';
import { LearningDatasetService } from '@api/collections/content-learning/services/learning-dataset.service';
import { LearningPilotEnrollmentService } from '@api/collections/content-learning/services/learning-pilot-enrollment.service';
import { LearningPromptSlotOutcomeService } from '@api/collections/content-learning/services/learning-prompt-slot-outcome.service';
import { LearningReadService } from '@api/collections/content-learning/services/learning-read.service';
import { LearningReleaseService } from '@api/collections/content-learning/services/learning-release.service';
import { LearningRunService } from '@api/collections/content-learning/services/learning-run.service';
import { resolveSlotOutcomeOrganizations } from '@api/collections/content-learning/utils/learning-prompt-slot-organizations.util';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { LearningPromptSlotOutcomeReport } from '@genfeedai/contracts/interfaces';
import {
  ContentLearningAccountSerializer,
  ContentLearningDatasetSerializer,
  ContentLearningOperationSerializer,
  ContentLearningReleaseSerializer,
  ContentLearningRunSerializer,
} from '@genfeedai/serializers';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
@Controller('admin/content-learning')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class ContentLearningAdminController {
  constructor(
    private readonly accountsService: LearningAccountService,
    private readonly datasets: LearningDatasetService,
    private readonly runs: LearningRunService,
    private readonly releases: LearningReleaseService,
    private readonly reads: LearningReadService,
    private readonly slotOutcomes: LearningPromptSlotOutcomeService,
    private readonly pilots: LearningPilotEnrollmentService,
  ) {}
  @Get('accounts')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async accounts(@Req() request: Request, @Query() query: LearningQueryDto) {
    return serializeCollection(
      request,
      ContentLearningAccountSerializer,
      // #6120: superadmin account inventory spans every organization.
      await crossOrgUnsafe(() => this.reads.accountInventory(query)),
    );
  }
  @Get('datasets')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async datasetList(@Req() request: Request, @Query() query: LearningQueryDto) {
    return serializeCollection(
      request,
      ContentLearningDatasetSerializer,
      await this.reads.datasetInventory(query),
    );
  }
  @Get('runs')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async runList(@Req() request: Request, @Query() query: LearningQueryDto) {
    return serializeCollection(
      request,
      ContentLearningRunSerializer,
      await this.reads.runInventory(query),
    );
  }
  @Get('releases')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async releaseList(@Req() request: Request, @Query() query: LearningQueryDto) {
    return serializeCollection(
      request,
      ContentLearningReleaseSerializer,
      await this.reads.releaseInventory(query),
    );
  }
  /**
   * Which structured prompt slots go with better or worse measured outcomes on
   * one organization's published media posts. Read-only and correlational.
   */
  @Get('prompt-slots')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async promptSlots(
    @Query() query: LearningPromptSlotOutcomeDto,
  ): Promise<{ data: LearningPromptSlotOutcomeReport }> {
    const organizations = resolveSlotOutcomeOrganizations(query);
    if ('error' in organizations) {
      throw new BadRequestException(organizations.error);
    }
    return {
      // tenant-scope-ignore: superadmin reads the organizations named in the query
      data: await crossOrgUnsafe(() =>
        this.slotOutcomes.report({
          brandId: query.brandId,
          credentialId: query.credentialId,
          organizationIds: organizations.organizationIds,
        }),
      ),
    };
  }
  @Post('datasets')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createDataset(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: LearningDatasetDto,
  ) {
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 10 * 1024 * 1024)
      throw new BadRequestException('Dataset import exceeds 10 MiB');
    return serializeSingle(
      request,
      ContentLearningDatasetSerializer,
      await this.datasets.create({
        ...body,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
      }),
    );
  }
  @Post('datasets/:id/train')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async train(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningRunDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningRunSerializer,
      await this.runs.request({
        ...body,
        datasetId: id,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
        type: 'train',
      }),
    );
  }
  @Post('runs/:id/evaluate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async evaluate(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningRunDto,
  ) {
    const parent = await this.reads.completedTraining(id);
    if (!parent)
      throw new BadRequestException('Completed parent training required');
    return serializeSingle(
      request,
      ContentLearningRunSerializer,
      await this.runs.request({
        ...body,
        datasetId: parent.datasetId,
        parentArtifactId: parent.resultArtifactId ?? undefined,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
        type: 'evaluate',
      }),
    );
  }
  @Post('runs/:id/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async cancel(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningRunControlDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningRunSerializer,
      await this.runs.cancel({
        id,
        requestId: body.requestId,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
      }),
    );
  }
  @Post('runs/:id/retry')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async retry(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningRunControlDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningRunSerializer,
      await this.runs.retry({
        id,
        requestId: body.requestId,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
      }),
    );
  }
  @Post('releases')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createRelease(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: LearningReleaseDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.releases.create({
        ...body,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
      }),
    );
  }
  @Post('releases/:id/control')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async controlRelease(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningReleaseControlDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.releases.control({
        ...body,
        id,
        actorId: user.userId ?? user.id,
        organizationId: user.organizationId,
      }),
    );
  }
  @Post('accounts/:id/pause')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async pauseAccount(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: LearningMutationDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accountsService.emergencyPause(user.userId ?? user.id, id, {
        ...body,
        reason: 'admin_emergency_pause',
      }),
    );
  }
  /**
   * Freezes a private pilot for one tenant account. The superadmin names the
   * tenant in `?organizationId=`; the tenant-context interceptor pins the
   * request to it, so nothing here reads across organizations.
   */
  @Post('experiments')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async preregisterExperiment(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LearningPilotTenantQueryDto,
    @Body() body: LearningPilotPreregisterDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.pilots.preregister(
        {
          organizationId: query.organizationId,
          actorId: user.userId ?? user.id,
        },
        body,
      ),
    );
  }
  @Post('experiments/:id/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async cancelExperiment(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: LearningPilotTenantQueryDto,
    @Body() body: LearningPilotStopDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.pilots.cancel(
        {
          organizationId: query.organizationId,
          actorId: user.userId ?? user.id,
        },
        id,
        body,
      ),
    );
  }
  @Get('health')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async health(@Req() request: Request, @Query() query: LearningQueryDto) {
    return this.accounts(request, query);
  }
}
