import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { PUBLISH_APPROVER_ROLES } from '@api/publish-approvals/publish-approver-roles';
import { ApiKeyScope } from '@genfeedai/contracts';
import { PublishApprovalSerializer } from '@genfeedai/serializers';
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('PublishApprovals')
@OrganizationModule('publishing')
@AssignedBrandsOnly('content')
@Controller('publish-approvals')
@UseGuards(RolesGuard)
export class PublishApprovalsController {
  constructor(private readonly approvalsService: PublishApprovalsService) {}

  @Post()
  @RolesDecorator(...PUBLISH_APPROVER_ROLES)
  @RequiredScopes(ApiKeyScope.POSTS_APPROVE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: unknown, // body-validation-audit: ignore - parsed with a zod schema in PublishApprovalContractCodec.parseCreateInput
  ) {
    const organization = user.organizationId;
    const actorUserId = user.userId ?? user.id;
    await this.approvalsService.assertApproverIsNotAuthor({
      actorUserId,
      body,
      organizationId: organization,
    });
    const approval = await this.approvalsService.createForPost({
      actorUserId,
      body,
      organizationId: organization,
      provenance: { surface: 'publish-approvals-api' },
    });
    return serializeSingle(request, PublishApprovalSerializer, approval);
  }
}
