import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CreateBatchHookRemixDto,
  CreateHookRemixDto,
} from '@api/endpoints/v1/hook-remix/dto/create-hook-remix.dto';
import { HookRemixService } from '@api/endpoints/v1/hook-remix/hook-remix.service';
import { HookRemixCreditsGuard } from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Hook Remix')
@AutoSwagger()
@Controller('hook-remix')
export class HookRemixController {
  constructor(
    private readonly hookRemixService: HookRemixService,
    private readonly loggerService: LoggerService,
  ) {}

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @UseGuards(HookRemixCreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a hook remix job' })
  async createHookRemix(
    @Body() dto: CreateHookRemixDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organization = user.organizationId;
      const userId = user.userId ?? user.id;

      return await this.hookRemixService.createHookRemix(
        dto,
        userId,
        organization,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'createHookRemix');
    }
  }

  @Post('batch')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 3, scope: 'user', windowMs: 60_000 })
  @UseGuards(HookRemixCreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @HttpCode(201)
  @ApiOperation({ summary: 'Create batch hook remix jobs' })
  async createBatchHookRemix(
    @Body() dto: CreateBatchHookRemixDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organization = user.organizationId;
      const userId = user.userId ?? user.id;

      return await this.hookRemixService.createBatchHookRemix(
        dto,
        userId,
        organization,
      );
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'createBatchHookRemix',
      );
    }
  }

  @Get(':jobId')
  @ApiOperation({ summary: 'Get a hook remix job' })
  async getJob(@Param('jobId') jobId: string) {
    try {
      return await this.hookRemixService.getJob(jobId);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'getJob');
    }
  }
}
