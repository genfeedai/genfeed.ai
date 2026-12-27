import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { VideoExtendDto } from '@api/collections/videos/dto/video-extend.dto';
import { VideoExtensionExecutionService } from '@api/collections/videos/services/video-extension-execution.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  ApiKeyScope,
  IngredientCategory,
  ModelCategory,
} from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { WorkflowExecutionSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

@AutoSwagger()
@UseInterceptors(RunCreditsInterceptor)
@AssignedBrandsOnly('content')
@Controller('videos')
@OrganizationModule('playground')
export class VideosExtendController {
  constructor(
    private readonly videosService: VideosService,
    private readonly extensionExecution: VideoExtensionExecutionService,
  ) {}

  @Post(':videoId/extend')
  @HttpCode(202)
  @ValidateModel({ category: ModelCategory.VIDEO })
  @UseGuards(ModelsGuard)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async extendVideo(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() dto: VideoExtendDto,
  ): Promise<JsonApiSingleResponse> {
    const source = await this.videosService.findOne({
      id: videoId,
      organizationId: user.organizationId,
      isDeleted: false,
      category: IngredientCategory.VIDEO,
      ...brandRestrictionWhere(user),
    });
    if (!source) return returnNotFound(VideosExtendController.name, videoId);
    // The existing workflow funding compiler owns the hold and terminal settlement.
    // Creating a draft or an ordinary HTTP hold cannot execute a continuation.
    const queued = await this.extensionExecution.enqueue(user, videoId, dto);
    const execution = await this.extensionExecution.findQueuedExecution(
      user,
      queued.executionId,
    );
    if (!execution)
      return returnNotFound(VideosExtendController.name, queued.executionId);
    return serializeSingle(request, WorkflowExecutionSerializer, execution);
  }
}
