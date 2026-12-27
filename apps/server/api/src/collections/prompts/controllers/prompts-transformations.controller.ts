import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ModelsService } from '@api/collections/models/services/models.service';
import { ParsePromptDto } from '@api/collections/prompts/dto/parse-prompt.dto';
import { PromptTransformationService } from '@api/collections/prompts/services/prompt-transformation.service';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { finalizeDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import { resolveTextModelMinimumCredits } from '@api/helpers/utils/credits/organization-credits-gate.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import {
  ActivitySource,
  ApiKeyScope,
  ByokProvider,
} from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { PromptSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('prompts')
@UseInterceptors(CreditsInterceptor)
@UseGuards(RolesGuard)
export class PromptsTransformationsController {
  constructor(
    readonly loggerService: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly promptTransformationService: PromptTransformationService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
  ) {}

  @Post('parse')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'PromptsOperationsController.parse',
    summary: 'parse',
  })
  @RequiredScopes(ApiKeyScope.PROMPTS_READ)
  parse(@Body() dto: ParsePromptDto, @CurrentUser() user: User) {
    return this.promptTransformationService.parse(dto, user);
  }

  @Post(':promptId/remix')
  @UseGuards(SubscriptionGuard, CreditsGuard)
  @Credits({
    allowByokBypass: true,
    description: 'Remix prompt generation using AI',
    modelKey: DEFAULT_MINI_TEXT_MODEL,
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.PROMPT_REMIX,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'PromptsOperationsController.createRemix',
    summary: 'createRemix',
  })
  @RequiredScopes(ApiKeyScope.PROMPTS_CREATE)
  async createRemix(
    @Req() request: Request,
    @Param('promptId') promptId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const prompt = await this.promptTransformationService.createRemix(
      request,
      promptId,
      user,
    );

    return serializeSingle(request, PromptSerializer, prompt);
  }

  @Post(':promptId/enhance')
  @UseGuards(SubscriptionGuard, CreditsGuard)
  @Credits({
    description: 'Prompt enhancement using AI',
    source: ActivitySource.PROMPT_ENHANCEMENT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'PromptsOperationsController.enhanceExisting',
    summary: 'enhanceExisting',
  })
  @RequiredScopes(ApiKeyScope.PROMPTS_UPDATE)
  async enhanceExisting(
    @Req() request: Request,
    @Param('promptId') promptId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const { model, prompt } =
      await this.promptTransformationService.enhanceExisting(
        promptId,
        user,
        this.textGenerationCreditsService.deferredKeyResolver(
          request,
          user.organizationId,
        ),
      );
    finalizeDeferredTextCredits(
      request,
      await resolveTextModelMinimumCredits(this.modelsService, model),
    );

    return serializeSingle(request, PromptSerializer, prompt);
  }
}
