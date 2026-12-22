import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { assertOwnerOrAdminWithSettingsGrant } from '@api/helpers/utils/auth/api-key-settings-grant.util';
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
@Controller('credentials/:credentialId/settings')
export class CredentialSettingsController {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly brandsService: BrandsService,
    private readonly prisma: PrismaService,
    private readonly roles: RolesGuard,
  ) {}

  /** The channel, only after the role and the brand grant allow it. */
  private async authorize(
    request: Request & RolesGuardRequest,
    user: AuthenticatedUser,
    credentialId: string,
  ) {
    await assertOwnerOrAdminWithSettingsGrant(
      this.roles,
      request,
      ApiKeyScope.BRAND_SETTINGS_WRITE,
    );
    const credential = await this.credentialsService.findOneSelect(
      { id: credentialId, organizationId: user.organizationId },
      {
        brandId: true,
        externalHandle: true,
        id: true,
        organizationId: true,
        platform: true,
      },
    );
    if (!credential) throw new NotFoundException('Credential', credentialId);
    assertPlatformAvailable(credential.platform);
    // A connection limited to some brands never reaches a channel of another
    // brand, and never one that belongs to no brand.
    if (credential.brandId) {
      await verifyBrandAccess(this.brandsService, credential.brandId, user);
    } else if (user.allowedBrandIds?.length) {
      throw new NotFoundException('Credential', credentialId);
    }
    return credential;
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
