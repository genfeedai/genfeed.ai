import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { AiInfluencerService } from '@api/services/ai-influencer/ai-influencer.service';
import { AiInfluencerWorkflowService } from '@api/services/ai-influencer/ai-influencer-workflow.service';
import {
  GeneratePostDto,
  ListPostsQueryDto,
  ScheduleDailyPostsDto,
} from '@api/services/ai-influencer/dto/generate-post.dto';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Admin / AI Influencer')
@Controller('admin/ai-influencer')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class AiInfluencerController {
  constructor(
    private readonly aiInfluencerService: AiInfluencerService,
    private readonly aiInfluencerWorkflow: AiInfluencerWorkflowService,
    private readonly loggerService: LoggerService,
  ) {}

  @RateLimit(RateLimitPresets.generationStart)
  @Post('generate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Generate and publish a post for a specific persona',
  })
  async generatePost(@Body() dto: GeneratePostDto) {
    try {
      const result = await this.aiInfluencerWorkflow.generatePost({
        aspectRatio: dto.aspectRatio,
        captionOverride: dto.caption,
        organizationId: dto.organizationId,
        personaSlug: dto.personaSlug,
        platforms: dto.platforms,
        promptOverride: dto.prompt,
      });

      return {
        data: result,
        success: true,
      };
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'AiInfluencerController.generatePost',
      );
    }
  }

  @Post('schedule')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Trigger daily schedule for all personas with autopilot enabled',
  })
  async scheduleDailyPosts(@Body() dto: ScheduleDailyPostsDto) {
    try {
      const result = await this.aiInfluencerWorkflow.runDailyPosts(
        dto.organizationId,
      );

      return {
        data: {
          results: result.results,
          totalGenerated: result.generated,
        },
        success: true,
      };
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'AiInfluencerController.scheduleDailyPosts',
      );
    }
  }

  @Get('posts')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'List generated AI influencer posts' })
  async listPosts(@Query() query: ListPostsQueryDto) {
    try {
      const result = await this.aiInfluencerService.listPosts({
        limit: query.limit,
        page: query.page,
        personaSlug: query.personaSlug,
      });

      return {
        data: result.docs,
        meta: {
          limit: result.limit,
          page: result.page,
          totalDocs: result.totalDocs,
        },
        success: true,
      };
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'AiInfluencerController.listPosts',
      );
    }
  }
}
