import { randomUUID } from 'node:crypto';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { CampaignLifecycleService } from '@api/collections/campaigns/services/campaign-lifecycle.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PostLifecycleService } from '@api/index';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import {
  ContentCampaignItemOutcomeStatus,
  MemberRole,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMediaUrlExtension } from '@libs/prisma/media-url.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error(
      'Post schedule refusal proof needs a disposable local database',
    );
  }
}

/**
 * A post the channel refuses must never stay SCHEDULED without an approval.
 * Runs the real approval and media readiness services against a database with
 * a video over Instagram's documented bitrate.
 */
describe.skipIf(!connectionString)(
  'scheduling a video the channel refuses',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    }).$extends(createMediaUrlExtension({ cdnUrl: 'http://127.0.0.1' }));
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const asPrisma = asPrismaService(prisma);
    const approvals = new PublishApprovalsService(
      asPrisma as never,
      new AgentArtifactReferenceService(asPrisma as never, logger as never),
      logger as never,
      new MediaReadinessService(
        asPrisma as never,
        {} as never,
        logger as never,
        {} as never,
      ) as never,
    );
    const enqueue = vi.fn();
    const service = new PostsService(
      asPrisma,
      logger as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
      undefined,
      undefined,
      approvals as never,
      { enqueue } as never,
    );
    const lifecycle = new PostLifecycleService(
      asPrisma as never,
      logger as never,
    );
    const suffix = randomUUID();
    const id = (name: string): string => `${name}-${suffix}`;
    const organizationId = id('org');
    const brandId = id('brand');
    const userId = id('user');
    const credentialId = id('credential');
    const refusedVideoId = id('refused-video');
    const acceptedVideoId = id('accepted-video');
    const scheduledDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    beforeAll(async () => {
      await prisma.user.create({ data: { handle: userId, id: userId } });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: brandId,
          organizationId,
          slug: brandId,
          userId,
        },
      });
      const role = await prisma.role.upsert({
        create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
        update: {},
        where: { key: MemberRole.CREATOR },
      });
      await prisma.member.create({
        data: {
          brands: { connect: [{ id: brandId }] },
          currentBrandId: brandId,
          organizationId,
          roleId: role.id,
          roleKey: MemberRole.CREATOR,
          userId,
        },
      });
      await prisma.credential.create({
        data: {
          brandId,
          id: credentialId,
          organizationId,
          platform: 'INSTAGRAM',
          userId,
        },
      });
      for (const [videoId, videoBitrate] of [
        [refusedVideoId, 30_000_000],
        [acceptedVideoId, 8_000_000],
      ] as const) {
        await prisma.ingredient.create({
          data: {
            brandId,
            category: 'VIDEO',
            id: videoId,
            mediaProbe: {
              audioCodec: 'aac',
              container: 'mp4',
              durationSeconds: 10,
              frameRate: 30,
              height: 1920,
              kind: 'video',
              probedAt: new Date().toISOString(),
              sizeBytes: 40_000_000,
              videoBitrate,
              videoCodec: 'h264',
              width: 1080,
            },
            organizationId,
            status: 'GENERATED',
            userId,
          },
        });
      }
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });

    const createPost = (label: string, videoId: string, isScheduled = true) =>
      service.create({
        brandId,
        category: PostCategory.VIDEO,
        credentialId,
        description: label,
        ingredients: [videoId],
        label,
        organizationId,
        platform: 'instagram',
        scheduledDate,
        targetExecutionState: isScheduled
          ? TargetExecutionState.SCHEDULED
          : TargetExecutionState.DRAFT,
        timezone: 'UTC',
        userId,
      } as never);

    const unapprovedScheduled = () =>
      prisma.post.findMany({
        select: { id: true, label: true },
        where: {
          organizationId,
          publishApprovalId: null,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        },
      });

    it('creates and approves a post whose video is accepted', async () => {
      const post = await createPost('accepted', acceptedVideoId);

      const row = await prisma.post.findUniqueOrThrow({
        where: { id: post.id },
      });
      expect(row.targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
      expect(row.publishApprovalId).toEqual(expect.any(String));
    });

    it('leaves no row behind when create is refused', async () => {
      await expect(createPost('refused', refusedVideoId)).rejects.toThrow();

      expect(
        await prisma.post.count({
          where: { label: 'refused', organizationId },
        }),
      ).toBe(0);
    });

    it('pauses only the refused post of a batch', async () => {
      const refused = await createPost('batch-refused', refusedVideoId, false);
      const accepted = await createPost(
        'batch-accepted',
        acceptedVideoId,
        false,
      );

      await expect(
        service.batchSchedule(
          [refused, accepted].map((post, index) => ({
            ingredientIds: [index === 0 ? refusedVideoId : acceptedVideoId],
            postId: post.id,
            scheduledDate: scheduledDate.toISOString(),
            text: 'batch',
          })),
          organizationId,
          { credentialId, platform: 'instagram' },
          userId,
        ),
      ).rejects.toThrow();

      expect(await unapprovedScheduled()).toEqual([]);
      const rows = await prisma.post.findMany({
        where: { id: { in: [refused.id, accepted.id] } },
      });
      expect(
        rows.find((row) => row.id === accepted.id)?.publishApprovalId,
      ).toEqual(expect.any(String));
      expect(
        rows.find((row) => row.id === refused.id)?.targetExecutionState,
      ).toBe(TargetExecutionState.PAUSED);
    });

    it('pauses a refused post when its campaign starts', async () => {
      const campaign = await prisma.campaign.create({
        data: { brandId, name: 'refusal', organizationId, userId },
      });
      const post = await createPost('campaign-refused', refusedVideoId, false);
      await prisma.post.update({
        data: { campaignId: campaign.id },
        where: { id: post.id },
      });

      const result = await new CampaignLifecycleService(
        asPrisma as never,
        logger as never,
        lifecycle,
        approvals as never,
        { enqueue } as never,
        {
          refreshForBooking: async () => {},
          refreshForPosts: async () => {},
        } as never,
      ).start(organizationId, userId, campaign.id);

      const row = await prisma.post.findUniqueOrThrow({
        where: { id: post.id },
      });
      expect(row.targetExecutionState).toBe(TargetExecutionState.PAUSED);
      expect(result.items).toEqual([
        expect.objectContaining({
          executionState: TargetExecutionState.PAUSED,
          id: post.id,
          retryable: true,
          status: ContentCampaignItemOutcomeStatus.FAILED,
        }),
      ]);
    });
  },
);
