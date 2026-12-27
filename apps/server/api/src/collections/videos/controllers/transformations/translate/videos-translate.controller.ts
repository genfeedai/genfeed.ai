import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TranslateVideoDto } from '@api/collections/videos/dto/translate-video.dto';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import { VideoSerializer } from '@genfeedai/serializers';
import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('videos')
@OrganizationModule('playground')
@UseGuards(RolesGuard, CreditsGuard)
export class VideosTranslateController {
  constructor(
    private readonly videoTranslationService: VideoTranslationService,
  ) {}

  // No @Credits decorator: the service holds credits per language at the
  // source video's measured length, and that path would also deduct a flat
  // credit on the response.
  @Post(':videoId/translate')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async translateVideo(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('videoId') videoId: string,
    @Body() body: TranslateVideoDto,
  ): Promise<JsonApiCollectionResponse> {
    const { unconfirmedIds, videos } =
      await this.videoTranslationService.translateVideo(user, videoId, body);
    return {
      ...serializeCollection(request, VideoSerializer, { docs: videos }),
      meta: { unconfirmedIds },
    };
  }
}
