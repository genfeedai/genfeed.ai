import type { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { MediaDeliveryScope } from '@genfeedai/contracts/interfaces';
import {
  assetResponseIds,
  ingredientResponseIds,
  projectMediaResponse,
  projectSocialAvatarUrls,
} from '@genfeedai/serializers';
import type { ConfigService } from '@libs/config/config.service';
import { signCdnUrl } from '@libs/media/media-url.util';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

interface AgentStreamMediaDependencies {
  agentThreadsService?: AgentThreadsService;
  configService?: ConfigService;
  mediaIssuer?: AuthorizedMediaUrlService;
  threadAccess?: AgentThreadAccessService;
}

interface AgentStreamMediaOwner {
  threadId: string;
  userId: string;
}

/**
 * The thread's media scope for the member the event is recorded as (#9962),
 * from a live access check. A denied member gets none, so no media is signed.
 */
async function resolveMediaScope(
  { agentThreadsService, threadAccess }: AgentStreamMediaDependencies,
  data: AgentStreamMediaOwner,
): Promise<MediaDeliveryScope | null> {
  const thread = await agentThreadsService?.findOneSelect(
    { id: data.threadId, isDeleted: false },
    { organizationId: true },
  );
  if (!thread?.organizationId || !threadAccess) return null;
  try {
    return await threadAccess.resolveMediaScope(
      { organizationId: thread.organizationId, userId: data.userId },
      data.threadId,
    );
  } catch (error: unknown) {
    if (
      error instanceof NotFoundException ||
      error instanceof ForbiddenException
    ) {
      return null;
    }
    throw error;
  }
}

async function projectMediaRecords(
  dependencies: AgentStreamMediaDependencies,
  data: AgentStreamMediaOwner,
): Promise<unknown> {
  const ids = ingredientResponseIds(data);
  const assetIds = assetResponseIds(data);
  if (ids.length === 0 && assetIds.length === 0) return data;
  const scope = await resolveMediaScope(dependencies, data);
  const { mediaIssuer } = dependencies;
  if (!scope || !mediaIssuer) return projectMediaResponse(data, [], false);
  const [ingredients, assets] = await Promise.all([
    mediaIssuer.projectIngredients(scope, ids),
    mediaIssuer.projectAssets(scope, assetIds),
  ]);
  return projectMediaResponse(data, ingredients, true, assets);
}

/**
 * Authorizes the media records of a live agent event for its member and signs
 * its stored profile pictures.
 */
export const projectAgentStreamMedia = traced(
  'projectAgentStreamMedia',
  async (
    dependencies: AgentStreamMediaDependencies,
    data: AgentStreamMediaOwner,
  ): Promise<unknown> => {
    const { configService } = dependencies;
    if (!configService?.isAuthorizedMediaDeliveryEnabled) return data;
    return projectSocialAvatarUrls(
      await projectMediaRecords(dependencies, data),
      (url) => signCdnUrl(url, configService.mediaUrlConfig),
    );
  },
);
