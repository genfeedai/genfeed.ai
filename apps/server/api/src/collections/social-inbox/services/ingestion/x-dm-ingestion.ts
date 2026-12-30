import {
  accountFieldsFromCredential,
  type SyncedItem,
} from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import { isProviderForbidden } from '@api/collections/social-inbox/services/ingestion/provider-poll-errors.util';
import {
  boundLimit,
  X_DM_RECONNECT_REASON,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import {
  SocialInboxProviderError,
  type SocialInboxScope,
} from '@api/collections/social-inbox/services/social-inbox.types';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { Platform, SocialConversationType } from '@genfeedai/contracts';
import { resolveDirectMessageCapability } from '@genfeedai/helpers';
import type { Credential } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const X_DM_MAX_PAGES = 5;

interface XDmIngestionPorts {
  findConnectedCredentials: (
    scope: SocialInboxScope,
    credentialId?: string,
  ) => Promise<Credential[]>;
  ingestBatch: (
    items: SyncedItem[],
    organizationId: string,
    platform: string,
    counts: { conversationsCreated: number; messagesCreated: number },
  ) => Promise<void>;
  pollProvider: <T>(
    platform: string,
    cursor: string | undefined,
    list: () => Promise<T>,
  ) => Promise<T>;
  twitterService: Pick<TwitterService, 'listDirectMessages'>;
}

export const ingestXInboxDms = traced(
  'ingestXInboxDms',
  async (
    scope: SocialInboxScope,
    options: { credentialId?: string; limit?: number },
    ports: XDmIngestionPorts,
  ): Promise<{ conversationsCreated: number; messagesCreated: number }> => {
    const limit = boundLimit(options.limit ?? 25);
    const credentials = await ports.findConnectedCredentials(
      scope,
      options.credentialId,
    );
    const counts = { conversationsCreated: 0, messagesCreated: 0 };
    const missingPermissionCredentialIds: string[] = [];

    for (const credential of credentials) {
      const brandId = credential.brandId;
      if (!brandId) {
        continue;
      }

      // A grant captured without dm.read cannot read DMs; calling X would
      // only earn a 403. Skip it and fail the sync with a typed reason below.
      if (
        resolveDirectMessageCapability({
          grantedScopes: credential.grantedScopes,
          grantedScopesCapturedAt: credential.grantedScopesCapturedAt,
          platform: Platform.TWITTER,
        }) === 'reconnect'
      ) {
        missingPermissionCredentialIds.push(credential.id);
        continue;
      }

      // X dm_events paginate with the provider next_token, not a stored
      // message id. Walk newest-first until a page adds nothing new.
      let paginationToken: string | undefined;
      for (let page = 0; page < X_DM_MAX_PAGES; page++) {
        let listing: Awaited<ReturnType<TwitterService['listDirectMessages']>>;
        try {
          listing = await ports.pollProvider(
            Platform.TWITTER,
            paginationToken,
            () =>
              ports.twitterService.listDirectMessages(
                scope.organizationId,
                brandId,
                {
                  limit,
                  ...(paginationToken ? { paginationToken } : {}),
                },
                credential.id,
              ),
          );
        } catch (error: unknown) {
          // A grant from before scope capture is only found out here.
          if (
            error instanceof SocialInboxProviderError &&
            isProviderForbidden(error.cause)
          ) {
            missingPermissionCredentialIds.push(credential.id);
            break;
          }
          throw error;
        }
        const createdBefore = counts.messagesCreated;

        for (const thread of listing.threads) {
          const orderedMessages = [...thread.messages].sort(
            (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
          );

          await ports.ingestBatch(
            orderedMessages.map((message) => ({
              input: {
                ...accountFieldsFromCredential(credential, scope.userId),
                body: message.text,
                brandId,
                conversationType: SocialConversationType.DM,
                createdAt: message.createdAt,
                credentialId: credential.id,
                externalConversationId: thread.conversationId,
                externalMessageId: message.messageId,
                externalThreadId: thread.conversationId,
                organizationId: scope.organizationId,
                participantExternalId:
                  message.senderId ?? thread.participantExternalId,
                participantHandle:
                  message.senderUsername ?? thread.participantUsername,
                participantName: message.senderName ?? thread.participantName,
                platform: Platform.TWITTER,
              },
              messageId: message.messageId,
              threadId: thread.conversationId,
            })),
            scope.organizationId,
            Platform.TWITTER,
            counts,
          );
        }

        paginationToken = listing.nextToken;
        if (!paginationToken || counts.messagesCreated === createdBefore) {
          break;
        }
      }
    }

    // Accounts that could be read were ingested above; the sync still fails
    // so the inbox shows why the others stayed empty instead of looking idle.
    if (missingPermissionCredentialIds.length > 0) {
      throw new SocialInboxProviderError(X_DM_RECONNECT_REASON, {
        credentialIds: missingPermissionCredentialIds,
        platform: Platform.TWITTER,
        reason: 'missing_permission',
      });
    }

    return counts;
  },
);
