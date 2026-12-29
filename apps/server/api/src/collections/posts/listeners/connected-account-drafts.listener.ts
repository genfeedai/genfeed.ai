import { CREDENTIAL_CONNECTED_EVENT } from '@api/collections/credentials/constants/credential-events.constants';
import type { CredentialConnectedEvent } from '@api/collections/credentials/credential.types';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { buildWriteCacheTags } from '@api/shared/services/base/base-cache-tags.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { TargetExecutionState } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/**
 * Drafts written before a channel was connected take the brand's first account
 * on it, so they can be published without picking it on each one. It only sets
 * the account: nothing is scheduled or published. With several accounts on the
 * channel the member chooses. A failure never reaches the connect callback.
 */
@Traced()
@Injectable()
export class ConnectedAccountDraftsListener {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheInvalidationService: CacheInvalidationService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(CREDENTIAL_CONNECTED_EVENT)
  async handleCredentialConnected({
    brandId,
    credentialId,
    organizationId,
    platform,
  }: CredentialConnectedEvent): Promise<void> {
    try {
      const connected = await this.prisma.credential.findFirst({
        select: { platform: true },
        where: scopedWhere(organizationId, {
          brandId,
          id: credentialId,
          isConnected: true,
        }),
      });
      if (!connected) return;
      const accounts = await this.prisma.credential.count({
        where: scopedWhere(organizationId, {
          brandId,
          isConnected: true,
          platform: connected.platform,
        }),
      });
      if (accounts !== 1) return;

      const { count } = await this.prisma.post.updateMany({
        data: { credentialId },
        where: scopedWhere(organizationId, {
          brandId,
          credentialId: null,
          platform,
          publishApprovalId: null,
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      });
      if (count === 0) return;
      // A direct write bypasses BaseService, so clear the post caches here.
      await this.cacheInvalidationService.invalidateByTags([
        ...buildWriteCacheTags('post', organizationId),
        'posts',
      ]);
    } catch (error: unknown) {
      this.logger.warn('Could not give drafts their connected account', {
        credentialId,
        error: error instanceof Error ? error.message : String(error),
        organizationId,
      });
    }
  }
}
