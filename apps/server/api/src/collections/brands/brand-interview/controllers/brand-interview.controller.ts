import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { SubmitBrandInterviewAnswerDto } from '@api/collections/brands/brand-interview/dto/submit-brand-interview-answer.dto';
import { BrandInterviewService } from '@api/collections/brands/brand-interview/services/brand-interview.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import { API_KEY_BRAND_EDIT_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import type {
  IActiveBrandInterview,
  IBrandInterviewAnswerResult,
  IBrandInterviewCompleteness,
  IBrandInterviewStartResult,
} from '@genfeedai/contracts/interfaces';
import type { BrandInterview } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpException,
  HttpStatus,
  Param,
  ParseBoolPipe,
  Post,
  Query,
} from '@nestjs/common';

@AutoSwagger()
@Controller('brands')
export class BrandInterviewController {
  constructor(
    _logger: LoggerService,
    private readonly brandInterviewService: BrandInterviewService,
  ) {}

  /**
   * Extract org context or throw 403.
   */
  private requireOrganizationId(
    user: User,
    readScope?: ITenantReadScope,
  ): string {
    const orgId = (
      readScope?.organizationId ?? user.organizationId
    )?.toString();

    if (!orgId) {
      throw new HttpException(
        {
          detail: 'Organization context is required',
          title: 'Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return orgId;
  }

  /**
   * POST /brands/:brandId/interview
   * Start (or resume) a brand context interview.
   * No request body — brand is in the path; org/user come from the session.
   */
  @Post(':brandId/interview')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async start(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ): Promise<IBrandInterviewStartResult> {
    const organizationId = this.requireOrganizationId(user);
    const userId = (user.userId ?? user.id)?.toString() ?? '';

    return this.brandInterviewService.start(brandId, organizationId, userId);
  }

  /**
   * GET /brands/:brandId/interview/active
   * Return the active (IN_PROGRESS) interview for a brand, or 404.
   */
  @TenantReadPolicy('selected')
  @Get(':brandId/interview/active')
  @ApiKeyReadAccess()
  async getActiveForBrand(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Query('isOnboarding', new DefaultValuePipe(false), ParseBoolPipe)
    isOnboarding = false,
  ): Promise<IActiveBrandInterview | null> {
    const organizationId = this.requireOrganizationId(
      user,
      resolveTenantReadScope(user),
    );
    return this.brandInterviewService.getActiveForBrand(
      brandId,
      organizationId,
      isOnboarding,
    );
  }

  /**
   * GET /brands/:brandId/completeness
   * Return brand completeness scores (interviewable gaps only).
   */
  @TenantReadPolicy('selected')
  @Get(':brandId/completeness')
  @ApiKeyReadAccess()
  async getCompleteness(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ): Promise<IBrandInterviewCompleteness> {
    const organizationId = this.requireOrganizationId(
      user,
      resolveTenantReadScope(user),
    );
    return this.brandInterviewService.getCompleteness(brandId, organizationId);
  }

  /**
   * GET /brands/interview/:interviewId
   * Fetch a specific interview session.
   */
  @TenantReadPolicy('selected')
  @Get('interview/:interviewId')
  @ApiKeyReadAccess()
  async getById(
    @Param('interviewId') interviewId: string,
    @CurrentUser() user: User,
  ): Promise<BrandInterview> {
    const organizationId = this.requireOrganizationId(
      user,
      resolveTenantReadScope(user),
    );
    return this.brandInterviewService.getById(interviewId, organizationId);
  }

  /**
   * POST /brands/interview/:interviewId/answer
   * Submit an answer to the current question.
   */
  @Post('interview/:interviewId/answer')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async submitAnswer(
    @Param('interviewId') interviewId: string,
    @CurrentUser() user: User,
    @Body() dto: SubmitBrandInterviewAnswerDto,
  ): Promise<IBrandInterviewAnswerResult> {
    const organizationId = this.requireOrganizationId(user);
    const userId = (user.userId ?? user.id)?.toString() ?? '';

    return this.brandInterviewService.submitAnswer(
      interviewId,
      organizationId,
      userId,
      dto.answer,
      dto.fieldKey,
      dto.isOnboarding,
    );
  }

  /**
   * POST /brands/interview/:interviewId/skip
   * Skip the current question and advance.
   */
  @Post('interview/:interviewId/skip')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async skipField(
    @Param('interviewId') interviewId: string,
    @CurrentUser() user: User,
  ): Promise<IBrandInterviewAnswerResult> {
    const organizationId = this.requireOrganizationId(user);
    const userId = (user.userId ?? user.id)?.toString() ?? '';
    return this.brandInterviewService.skipField(
      interviewId,
      organizationId,
      userId,
    );
  }

  /**
   * POST /brands/interview/:interviewId/complete
   * Finish an Expert Path interview after its positioning section and
   * generate the scored harness profile draft.
   */
  @Post('interview/:interviewId/complete')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async complete(
    @Param('interviewId') interviewId: string,
    @CurrentUser() user: User,
  ): Promise<IBrandInterviewAnswerResult> {
    const organizationId = this.requireOrganizationId(user);
    const userId = (user.userId ?? user.id)?.toString() ?? '';
    return this.brandInterviewService.complete(
      interviewId,
      organizationId,
      userId,
    );
  }

  /**
   * POST /brands/interview/:interviewId/abandon
   * Abandon an in-progress interview.
   */
  @Post('interview/:interviewId/abandon')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async abandon(
    @Param('interviewId') interviewId: string,
    @CurrentUser() user: User,
  ): Promise<BrandInterview> {
    const organizationId = this.requireOrganizationId(user);
    return this.brandInterviewService.abandon(interviewId, organizationId);
  }
}
