import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  FeedbackHistoryDto,
  IssueDraftFeedbackDto,
  ReadDraftFeedbackDto,
  SubmitDraftFeedbackDto,
} from '@api/collections/posts/dto/draft-feedback.dto';
import { DraftFeedbackService } from '@api/collections/posts/services/draft-feedback.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  RolesDecorator,
  SkipRoles,
} from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@OrganizationModule('publishing')
@AssignedBrandsOnly()
@Controller('posts')
@UseGuards(RolesGuard)
export class DraftFeedbackController {
  constructor(private readonly feedback: DraftFeedbackService) {}
  @Post(':postId/feedback-links')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @Header('Cache-Control', 'no-store')
  issue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId') postId: string,
    @Body() dto: IssueDraftFeedbackDto,
  ) {
    return this.feedback.issue(user, postId, dto.hours);
  }
  @Get(':postId/feedback-links')
  @RequiredScopes(ApiKeyScope.POSTS_READ)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @Header('Cache-Control', 'no-store')
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId') postId: string,
    @Query() query: FeedbackHistoryDto,
  ) {
    return this.feedback.history(user, postId, query.before);
  }
  @Delete(':postId/feedback-links/:id')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId') postId: string,
    @Param('id') id: string,
  ) {
    return this.feedback.revoke(user, postId, id);
  }
}
@AutoSwagger()
// Guests have no workspace role. Both operations require a scoped capability
// that the service validates against the current draft revision.
@Controller('public/draft-feedback')
export class GuestFeedbackController {
  constructor(private readonly feedback: DraftFeedbackService) {}
  @Post('read')
  @Public()
  @SkipRoles()
  @RateLimit({ limit: 30, scope: 'ip', windowMs: 60_000 })
  @Header('Cache-Control', 'no-store')
  read(@Body() dto: ReadDraftFeedbackDto) {
    return this.feedback.access(dto.token);
  }
  @Post('submit')
  @Public()
  @SkipRoles()
  @RateLimit({ limit: 10, scope: 'ip', windowMs: 60_000 })
  @Header('Cache-Control', 'no-store')
  submit(@Body() dto: SubmitDraftFeedbackDto) {
    return this.feedback.access(dto.token, dto.feedback.trim());
  }
}
