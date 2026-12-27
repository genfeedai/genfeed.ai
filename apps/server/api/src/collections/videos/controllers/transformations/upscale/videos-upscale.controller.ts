import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { VideoEditDto } from '@api/collections/videos/dto/video-edit.dto';
import { VideoUpscaleService } from '@api/collections/videos/services/video-upscale.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { SingleOutputCreditsGuard } from '@api/helpers/guards/credits/single-output-credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  ActivitySource,
  ApiKeyScope,
  ModelCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('videos')
@OrganizationModule('playground')
export class VideosUpscaleController {
  constructor(private readonly videoUpscaleService: VideoUpscaleService) {}

  @Post(':videoId/upscale')
  // An upscale always yields one video, so SingleOutputCreditsGuard keeps a raw
  // `outputs` value from changing the reservation away from the one-output quote.
  @UseGuards(SingleOutputCreditsGuard, CreditsGuard, ModelsGuard)
  // CreditsGuard prices via modelKey; CreditsInterceptor deducts on success only.
  // Manual deduct was removed to match lip-sync and avoid double-charging.
  @Credits({
    description: 'Video upscaling',
    settlement: 'completion',
    // #5294 no allowByokBypass: dispatchUpscale() calls
    // replicateService.runModel with no key override, so credits charge
    // normally by default.
    isBodyModelPriced: true,
    modelKey: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
    source: ActivitySource.VIDEO_UPSCALE,
  })
  @UseInterceptors(CreditsInterceptor)
  @ValidateModel({ category: ModelCategory.VIDEO_UPSCALE })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async upscaleVideo(
    @Req() request: RequestWithSelectedModel,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() videoEditDto: VideoEditDto,
  ): Promise<JsonApiSingleResponse> {
    const upscaledVideo = await this.videoUpscaleService.upscaleVideo(
      request,
      user,
      videoId,
      videoEditDto,
    );

    return serializeSingle(request, IngredientSerializer, upscaledVideo);
  }
}
