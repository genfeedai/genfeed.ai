import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { authorizeCredentialManager } from '@api/collections/credentials/utils/authorize-credential-manager.util';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ApiKeyScope, TargetExecutionState } from '@genfeedai/contracts';
import { Controller, Delete, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';

/** Scheduled posts listed in a disconnect preview; the total is always exact. */
const DISCONNECT_PREVIEW_POST_LIMIT = 20;

/**
 * Channel settings for an MCP connection that carries `brand-settings:write`:
 * disconnecting a channel. Posting times keep their existing route. The owner or admin
 * check reads the live membership, and the channel's brand must be visible to
 * the caller (organization, brand limit, assignment) before anything is read
 * or changed. Nothing here returns a token or a secret.
 */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('credentials/:credentialId/settings')
export class CredentialSettingsController {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly brandsService: BrandsService,
    private readonly prisma: PrismaService,
    private readonly roles: RolesGuard,
  ) {}

  private authorize(
    request: Request & RolesGuardRequest,
    user: AuthenticatedUser,
    credentialId: string,
  ) {
    return authorizeCredentialManager(
      {
        brandsService: this.brandsService,
        credentialsService: this.credentialsService,
        roles: this.roles,
      },
      request,
      user,
      credentialId,
      {
        brandId: true,
        externalHandle: true,
        id: true,
        organizationId: true,
        platform: true,
      },
    );
  }

  /** What disconnecting changes: the scheduled posts that would lose their channel. */
  @Get('disconnect-preview')
  @TenantReadPolicy('mutating')
  @RequiredScopes(ApiKeyScope.BRAND_SETTINGS_WRITE, ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async previewDisconnect(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
  ) {
    const credential = await this.authorize(request, user, credentialId);
    const where = scopedWhere(credential.organizationId, {
      credentialId,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    const [total, posts] = await Promise.all([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        orderBy: { scheduledDate: 'asc' },
        select: { id: true, label: true, scheduledDate: true },
        take: DISCONNECT_PREVIEW_POST_LIMIT,
        where,
      }),
    ]);
    return {
      data: {
        channel: {
          brandId: credential.brandId,
          handle: credential.externalHandle,
          id: credential.id,
          platform: credential.platform,
        },
        scheduledPosts: posts,
        scheduledPostsTotal: total,
      },
    };
  }

  /** Disconnects the channel (soft delete). Posts already published stay. */
  @Delete()
  @RequiredScopes(ApiKeyScope.BRAND_SETTINGS_WRITE, ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async disconnect(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('credentialId') credentialId: string,
  ) {
    await this.authorize(request, user, credentialId);
    await this.credentialsService.remove(credentialId);
    return { data: { disconnected: true, id: credentialId } };
  }
}
