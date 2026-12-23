import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  TwitterPipelineDraftDto,
  TwitterPipelinePublishDto,
  TwitterPipelineSearchDto,
} from '@api/services/twitter-pipeline/dto/twitter-pipeline.dto';
import { TwitterPipelineService } from '@api/services/twitter-pipeline/twitter-pipeline.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

@Controller('organizations/:organizationId/twitter-pipeline')
@UseGuards(RolesGuard)
export class TwitterPipelineController {
  constructor(private readonly twitterqueryService: TwitterPipelineService) {}

  @Post('search')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('discovery')
  @HttpCode(HttpStatus.OK)
  search(
    @Param('organizationId') organizationId: string,
    @Body() dto: TwitterPipelineSearchDto,
  ) {
    return this.twitterqueryService.search(
      organizationId,
      dto.brandId,
      dto.query,
      {
        maxResults: dto.maxResults,
      },
    );
  }

  @Post('draft')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('discovery')
  @HttpCode(HttpStatus.OK)
  draft(
    @Param('organizationId') organizationId: string,
    @Body() dto: TwitterPipelineDraftDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.twitterqueryService.draft(
      organizationId,
      dto.searchResults,
      dto.voiceConfig,
      dto.brandId,
      user,
    );
  }

  @AssignedBrandsOnly()
  @Post('publish')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('publishing')
  @HttpCode(HttpStatus.OK)
  publish(
    @Param('organizationId') organizationId: string,
    @Body() dto: TwitterPipelinePublishDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.twitterqueryService.publish(
      organizationId,
      dto.brandId,
      {
        targetTweetId: dto.targetTweetId,
        text: dto.text,
        type: dto.type,
      },
      user.userId,
    );
  }
}
