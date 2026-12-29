import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import type { AgentArtifactReferenceService } from '@api/index';
import type { IPreparePostMediaInput } from '@api/services/channel-video/channel-video.types';
import { createMemberTables } from '@api/shared/testing/member-tables.fixture';
import { CredentialPlatform } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-18T10:00:00.000Z');

function createService(preparedMedia: string | null) {
  let ingredientId = 'video-1';
  const readPost = async () => ({
    agentContextVersion: 4,
    brandId: 'brand-1',
    credentialId: 'credential-1',
    id: 'post-1',
    ingredientLinks: [{ ingredient: { id: ingredientId }, ingredientId }],
    isDeleted: false,
    organizationId: 'org-1',
    platform: CredentialPlatform.INSTAGRAM,
    publishApprovalId: null,
    scheduledDate: new Date('2026-12-19T10:00:00.000Z'),
    status: 'scheduled',
    targetExecutionState: 'scheduled',
    timezone: 'UTC',
  });
  const publishApproval = {
    create: vi.fn().mockImplementation(({ data }) => ({
      ...data,
      createdAt: NOW,
      executedAt: null,
      invalidatedAt: null,
      invalidationReason: null,
      lastError: null,
      updatedAt: NOW,
    })),
    findFirst: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
  };
  const post = { findFirst: vi.fn(readPost), update: vi.fn(readPost) };
  const pinnedMedia: string[] = [];
  const checkedMedia: string[][] = [];
  const preparePostMedia = vi.fn(async (_input: IPreparePostMediaInput) => {
    if (!preparedMedia) return false;
    ingredientId = preparedMedia;
    return true;
  });
  const service = new PublishApprovalsService(
    {
      ...createMemberTables({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      }).delegates,
      $transaction: vi.fn(async (callback) =>
        callback({ post, publishApproval }),
      ),
      post,
      publishApproval,
    } as never,
    {
      createOrReuseVersionPin: vi.fn(async () => {
        pinnedMedia.push(ingredientId);
        return { id: 'pin-1' };
      }),
    } as unknown as AgentArtifactReferenceService,
    { log: vi.fn() } as never,
    {
      evaluatePublishReadiness: async ({
        assetIds,
      }: {
        assetIds: string[];
      }) => {
        checkedMedia.push(assetIds);
        return {
          checkedAt: NOW.toISOString(),
          diagnostics: [],
          isBlocked: false,
        };
      },
    } as never,
    undefined,
    { preparePostMedia },
  );
  return { checkedMedia, pinnedMedia, preparePostMedia, service };
}

const approve = (service: PublishApprovalsService) =>
  service.createForCurrentPost({
    actorUserId: 'user-1',
    mode: 'scheduled',
    organizationId: 'org-1',
    postId: 'post-1',
    provenance: { surface: 'test' },
  });

describe('publish approval media preparation', () => {
  it('pins and checks the converted copy instead of the original', async () => {
    const { checkedMedia, pinnedMedia, preparePostMedia, service } =
      createService('copy-1');

    await approve(service);

    expect(preparePostMedia.mock.calls[0][0]).toMatchObject({
      assetIds: ['video-1'],
      credentialId: 'credential-1',
      organizationId: 'org-1',
      platform: CredentialPlatform.INSTAGRAM,
    });
    expect(pinnedMedia).toEqual(['copy-1']);
    expect(checkedMedia).toEqual([['copy-1']]);
  });

  it('keeps the original when nothing was converted', async () => {
    const { checkedMedia, pinnedMedia, service } = createService(null);

    await approve(service);

    expect(pinnedMedia).toEqual(['video-1']);
    expect(checkedMedia).toEqual([['video-1']]);
  });
});
