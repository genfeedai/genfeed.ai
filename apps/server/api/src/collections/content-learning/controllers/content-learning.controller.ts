import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  LearningConsentDto,
  LearningReceivingDto,
} from '@api/collections/content-learning/dto/learning-consent.dto';
import { LearningControlDto } from '@api/collections/content-learning/dto/learning-control.dto';
import { LearningEligibilityDto } from '@api/collections/content-learning/dto/learning-eligibility.dto';
import {
  LearningPilotEnrollDto,
  LearningPilotStopDto,
} from '@api/collections/content-learning/dto/learning-pilot.dto';
import { LearningQueryDto } from '@api/collections/content-learning/dto/learning-query.dto';
import { LearningAccountService } from '@api/collections/content-learning/services/learning-account.service';
import { LearningOperationService } from '@api/collections/content-learning/services/learning-operation.service';
import { LearningPilotEnrollmentService } from '@api/collections/content-learning/services/learning-pilot-enrollment.service';
import { LearningReadService } from '@api/collections/content-learning/services/learning-read.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  ContentLearningAccountSerializer,
  ContentLearningEvidenceSerializer,
  ContentLearningExperimentSerializer,
  ContentLearningOperationSerializer,
  ContentLearningPolicySerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
@Controller('content-learning')
@UseGuards(RolesGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class ContentLearningController {
  constructor(
    private readonly accounts: LearningAccountService,
    private readonly operations: LearningOperationService,
    private readonly reads: LearningReadService,
    private readonly pilots: LearningPilotEnrollmentService,
  ) {}
  /** A brand-restricted key reaches only the pilots of its own brands' accounts. */
  private async assertBrandAllowed(
    user: AuthenticatedUser,
    organizationId: string,
    credentialId: string,
  ) {
    if (!user.allowedBrandIds) return;
    const { brandId } = await this.accounts.read(organizationId, credentialId);
    if (!user.allowedBrandIds.includes(brandId))
      throw new NotFoundException('Account');
  }
  private async brandActor(user: AuthenticatedUser, credentialId: string) {
    const actor = await this.actor(user);
    await this.assertBrandAllowed(user, actor.organizationId, credentialId);
    return actor;
  }
  private async actor(user: AuthenticatedUser) {
    const actor = {
      organizationId: user.organizationId,
      actorId: user.userId ?? user.id,
    };
    await this.operations.assertMember(actor);
    return actor;
  }
  @TenantReadPolicy('owner')
  @Get('accounts')
  @ApiKeyReadAccess()
  async accountsList(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LearningQueryDto,
  ) {
    const actor = await this.actor(user);
    if (!query.brandId) throw new BadRequestException('brandId required');
    return serializeCollection(request, ContentLearningAccountSerializer, {
      docs: await this.accounts.list(actor, query.brandId),
    });
  }
  @TenantReadPolicy('owner')
  @Get('accounts/:credentialId')
  @ApiKeyReadAccess()
  async account(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
  ) {
    const actor = await this.actor(user);
    return serializeSingle(
      request,
      ContentLearningAccountSerializer,
      await this.accounts.read(actor.organizationId, credentialId),
    );
  }
  @TenantReadPolicy('owner')
  @Get('accounts/:credentialId/evidence')
  @ApiKeyReadAccess()
  async evidence(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Query() query: LearningQueryDto,
  ) {
    const actor = await this.actor(user);
    return serializeCollection(request, ContentLearningEvidenceSerializer, {
      docs: await this.reads.evidence(
        actor.organizationId,
        credentialId,
        query,
      ),
    });
  }
  @TenantReadPolicy('owner')
  @Get('decisions/:id')
  @ApiKeyReadAccess()
  async decision(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const actor = await this.actor(user);
    return serializeSingle(
      request,
      ContentLearningEvidenceSerializer,
      await this.reads.decision(actor.organizationId, id),
    );
  }
  /** The learning decision that generated, or was bound to, a post. */
  @TenantReadPolicy('owner')
  @Get('posts/:postId/decision')
  @ApiKeyReadAccess()
  async postDecision(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId') postId: string,
  ) {
    const actor = await this.actor(user);
    return serializeSingle(
      request,
      ContentLearningEvidenceSerializer,
      await this.reads.postDecision(actor.organizationId, postId),
    );
  }
  @TenantReadPolicy('owner')
  @Get('policies/:id')
  @ApiKeyReadAccess()
  async policy(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const actor = await this.actor(user);
    return serializeSingle(
      request,
      ContentLearningPolicySerializer,
      await this.reads.policy(actor.organizationId, id),
    );
  }
  /** The account's private pilots and its own enrollment in each. */
  @TenantReadPolicy('owner')
  @Get('accounts/:credentialId/experiments')
  @ApiKeyReadAccess()
  async experiments(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
  ) {
    const actor = await this.actor(user);
    await this.assertBrandAllowed(user, actor.organizationId, credentialId);
    await this.accounts.credential(actor.organizationId, credentialId);
    return serializeCollection(request, ContentLearningExperimentSerializer, {
      docs: await this.pilots.list(actor.organizationId, credentialId),
    });
  }
  @Post('accounts/:credentialId/experiments/:experimentId/enroll')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER)
  async enrollExperiment(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Param('experimentId') experimentId: string,
    @Body() body: LearningPilotEnrollDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.pilots.enroll(
        await this.brandActor(user, credentialId),
        credentialId,
        experimentId,
        body,
      ),
    );
  }
  @Post('accounts/:credentialId/experiments/:experimentId/withdraw')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async withdrawExperiment(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Param('experimentId') experimentId: string,
    @Body() body: LearningPilotStopDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.pilots.withdraw(
        await this.brandActor(user, credentialId),
        credentialId,
        experimentId,
        body,
      ),
    );
  }
  @Post('accounts/:credentialId/control')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async control(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Body() body: LearningControlDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accounts.control(await this.actor(user), credentialId, body),
    );
  }
  @Patch('accounts/:credentialId/sharing')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async sharing(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Body() body: LearningConsentDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accounts.sharing(await this.actor(user), credentialId, body),
    );
  }
  @Patch('accounts/:credentialId/shared-release')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async receiving(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
    @Body() body: LearningReceivingDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accounts.receiving(await this.actor(user), credentialId, body),
    );
  }
  @Post('posts/:postId/eligibility')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async eligibility(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId') postId: string,
    @Body() body: LearningEligibilityDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accounts.attest(await this.actor(user), postId, body),
    );
  }
  @Patch('brands/:brandId/shared-release')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async brandReceiving(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Body() body: LearningReceivingDto,
  ) {
    return serializeSingle(
      request,
      ContentLearningOperationSerializer,
      await this.accounts.brandReceiving(await this.actor(user), brandId, body),
    );
  }
}
