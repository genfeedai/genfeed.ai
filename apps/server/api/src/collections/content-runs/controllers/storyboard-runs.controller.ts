import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ApproveStoryboardPlanDto,
  CreateStoryboardRunDto,
  CreateStoryboardSlideshowPostDto,
  DraftStoryboardPlanDto,
  GenerateStoryboardStillsDto,
  ListStoryboardRunsDto,
  QuoteStoryboardARollDto,
  QuoteStoryboardStillsDto,
  RenderStoryboardARollDto,
  ReplaceStoryboardCharacterDto,
  ResetStoryboardPlanDto,
  TranslateStoryboardRunDto,
  UpdateStoryboardPlanDto,
  UpdateStoryboardSourceDto,
} from '@api/collections/content-runs/dto/storyboard-run.dto';
import { StoryboardARollService } from '@api/collections/content-runs/services/storyboard-a-roll.service';
import { StoryboardCharacterReplaceService } from '@api/collections/content-runs/services/storyboard-character-replace.service';
import { StoryboardLongFormAssemblyService } from '@api/collections/content-runs/services/storyboard-long-form-assembly.service';
import { StoryboardLongFormEstimateService } from '@api/collections/content-runs/services/storyboard-long-form-estimate.service';
import { StoryboardLongFormTranslationService } from '@api/collections/content-runs/services/storyboard-long-form-translation.service';
import { StoryboardRunCapabilitiesService } from '@api/collections/content-runs/services/storyboard-run-capabilities.service';
import { StoryboardRunsService } from '@api/collections/content-runs/services/storyboard-runs.service';
import { StoryboardSlideshowPostService } from '@api/collections/content-runs/services/storyboard-slideshow-post.service';
import { StoryboardStillsService } from '@api/collections/content-runs/services/storyboard-stills.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  StoryboardRunSerializer,
  StoryboardRunSummarySerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';

@Controller('brands/:brandId/storyboard-runs')
@OrganizationModule('storyboard')
export class StoryboardRunsController {
  constructor(
    private readonly runs: StoryboardRunsService,
    private readonly capabilities: StoryboardRunCapabilitiesService,
    private readonly characters: StoryboardCharacterReplaceService,
    private readonly stills: StoryboardStillsService,
    private readonly aRoll: StoryboardARollService,
    private readonly assembly: StoryboardLongFormAssemblyService,
    private readonly estimates: StoryboardLongFormEstimateService,
    private readonly translations: StoryboardLongFormTranslationService,
    private readonly slideshowPosts: StoryboardSlideshowPostService,
  ) {}

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async create(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Body() body: CreateStoryboardRunDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.create(user.organizationId, brandId, user.userId, body),
    );
  }

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  async list(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Query() query: ListStoryboardRunsDto,
  ) {
    return serializeCollection(request, StoryboardRunSummarySerializer, {
      docs: await this.runs.list(
        resolveTenantReadScope(user).organizationId,
        brandId,
        query,
      ),
    });
  }

  @TenantReadPolicy('selected')
  @Get(':runId')
  @ApiKeyReadAccess()
  async get(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.get(
        resolveTenantReadScope(user).organizationId,
        brandId,
        runId,
      ),
    );
  }

  @Post(':runId/shots/:shotId/character-replacement')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async replaceCharacter(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @Param('shotId') shotId: string,
    @CurrentUser() user: User,
    @Body() body: ReplaceStoryboardCharacterDto,
  ) {
    return this.characters.replace(
      user.organizationId,
      brandId,
      runId,
      shotId,
      body,
    );
  }

  @TenantReadPolicy('selected')
  @Get(':runId/shots/:shotId/character-replacements')
  @ApiKeyReadAccess()
  characterReplacements(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @Param('shotId') shotId: string,
    @CurrentUser() user: User,
  ) {
    return this.characters.list(
      resolveTenantReadScope(user).organizationId,
      brandId,
      runId,
      shotId,
    );
  }

  @TenantReadPolicy('mutating')
  @Get(':runId/shots/:shotId/character-replacements/:operationId')
  @ApiKeyReadAccess()
  characterReplacementStatus(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @Param('shotId') shotId: string,
    @Param('operationId') operationId: string,
    @CurrentUser() user: User,
  ) {
    return this.characters.getStatus(
      user.organizationId,
      brandId,
      runId,
      shotId,
      operationId,
    );
  }

  @RateLimit(RateLimitPresets.quote)
  @Post(':runId/stills/quote')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  quoteStills(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteStoryboardStillsDto,
  ) {
    return this.stills.quote(user.organizationId, brandId, runId, body);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':runId/stills')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async generateStills(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: GenerateStoryboardStillsDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.stills.generate(
        user.organizationId,
        brandId,
        runId,
        user.userId,
        body,
      ),
    );
  }

  @Post(':runId/stills/reconcile')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async reconcileStills(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.stills.reconcile(user.organizationId, brandId, runId),
    );
  }

  /** Everything the long-form video still costs, before any spend (#8221). */
  @RateLimit(RateLimitPresets.quote)
  @Post(':runId/long-form/estimate')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  estimateLongForm(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteStoryboardARollDto,
  ) {
    return this.estimates.estimate(
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
  }

  /** A new storyboard with the script in another language (#8226). */
  @Post(':runId/long-form/translations')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  translateLongForm(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: TranslateStoryboardRunDto,
  ) {
    return this.translations.translate(
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
  }

  /** One draft post from an approved slideshow; never scheduled or published (#8896). */
  @Post(':runId/slideshow/post')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  createSlideshowPost(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: CreateStoryboardSlideshowPostDto,
  ) {
    return this.slideshowPosts.createDraft(
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
  }

  @RateLimit(RateLimitPresets.quote)
  @Post(':runId/a-roll/quote')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  quoteARoll(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteStoryboardARollDto,
  ) {
    return this.aRoll.quote(
      'aRoll',
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':runId/a-roll')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async renderARoll(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: RenderStoryboardARollDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.aRoll.render(
        'aRoll',
        user.organizationId,
        brandId,
        runId,
        user.userId,
        body,
      ),
    );
  }

  @Post(':runId/a-roll/reconcile')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async reconcileARoll(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.aRoll.reconcile(user.organizationId, brandId, runId),
    );
  }

  @RateLimit(RateLimitPresets.quote)
  @Post(':runId/animatic/quote')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  quoteAnimatic(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteStoryboardARollDto,
  ) {
    return this.aRoll.quote(
      'animatic',
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':runId/animatic')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async renderAnimatic(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: RenderStoryboardARollDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.aRoll.render(
        'animatic',
        user.organizationId,
        brandId,
        runId,
        user.userId,
        body,
      ),
    );
  }

  /** Opens the rendered long-form video as an Editor project. */
  @Post(':runId/long-form/assemble')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  assembleLongForm(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return this.assembly.assemble(user, brandId, runId, 'aRoll');
  }

  /** Opens the animatic: the spoken draft under the presenter's photo. */
  @Post(':runId/animatic/assemble')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  assembleAnimatic(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return this.assembly.assemble(user, brandId, runId, 'animatic');
  }

  @TenantReadPolicy('selected')
  @Get(':runId/capabilities')
  @ApiKeyReadAccess()
  async getCapabilities(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    const { organizationId } = resolveTenantReadScope(user);
    return this.capabilities.get(organizationId, brandId, runId);
  }

  @Patch(':runId/plan')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async updatePlan(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: UpdateStoryboardPlanDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.updatePlan(user.organizationId, brandId, runId, body),
    );
  }

  @Post(':runId/plan/reset')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async resetPlan(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: ResetStoryboardPlanDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.resetPlan(user.organizationId, brandId, runId, body),
    );
  }

  @Post(':runId/plan/draft')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async draftPlan(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: DraftStoryboardPlanDto,
  ) {
    const { notice, run } = await this.runs.draftPlan(
      user.organizationId,
      brandId,
      runId,
      user.userId,
      body,
    );
    const serialized = serializeSingle(request, StoryboardRunSerializer, run);
    return notice ? { ...serialized, meta: { notice } } : serialized;
  }

  @Post(':runId/plan/approve')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async approvePlan(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: ApproveStoryboardPlanDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.approvePlan(user.organizationId, brandId, runId, body),
    );
  }

  @Patch(':runId/source')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async updateSource(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: UpdateStoryboardSourceDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.runs.updateSource(user.organizationId, brandId, runId, body),
    );
  }
}
