import { randomUUID } from 'node:crypto';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import {
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type { ScheduledPostWorkflowInput } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { MemberRole } from '@genfeedai/contracts';

/**
 * One brand with a connected X account on real PostgreSQL, and the real posts
 * service and publish approvals. `publishJobs` holds the publish jobs they ask
 * for; nothing runs them unless a test does.
 */
export function openPostGenerationWorld(connectionString: string | undefined) {
  const { close, db, prisma } = openAcceptanceDatabase(
    connectionString ?? 'postgresql://127.0.0.1/unused_test',
  );
  const suffix = randomUUID();
  const organizationId = `org-${suffix}`;
  const brandId = `brand-${suffix}`;
  const userId = `user-${suffix}`;
  const credentialId = `credential-${suffix}`;

  const publishJobs: ScheduledPostWorkflowInput[] = [];
  const references = new AgentArtifactReferenceService(prisma, silentLogger);
  const approvals = new PublishApprovalsService(
    prisma,
    references,
    silentLogger,
  );
  const posts = new PostsService(
    prisma,
    silentLogger,
    { completeMissions: async () => [] } as never,
    undefined,
    undefined,
    approvals,
    {
      enqueue: async (request: ScheduledPostWorkflowInput) =>
        publishJobs.push(request),
    } as never,
  );
  const recorder = new ActivityRecorderService(
    prisma,
    { enqueue: async () => undefined } as never,
    { publishInboxUpdate: async () => undefined } as never,
    silentLogger,
  );

  async function seed() {
    await db.user.create({ data: { handle: userId, id: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    await db.brand.create({
      data: {
        id: brandId,
        label: brandId,
        organizationId,
        slug: brandId,
        userId,
      },
    });
    const role = await db.role.upsert({
      create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
      update: {},
      where: { key: MemberRole.CREATOR },
    });
    await db.member.create({
      data: {
        brands: { connect: [{ id: brandId }] },
        currentBrandId: brandId,
        organizationId,
        roleId: role.id,
        roleKey: MemberRole.CREATOR,
        userId,
      },
    });
    await db.credential.create({
      data: {
        brandId,
        id: credentialId,
        isConnected: true,
        organizationId,
        platform: 'TWITTER',
        userId,
      },
    });
  }

  const publishRequestsFor = async (ids: string[]) => ({
    approvals: await db.publishApproval.count({
      where: { organizationId, postId: { in: ids } },
    }),
    jobs: publishJobs.filter(({ postId }) => ids.includes(postId)).length,
  });

  return {
    approvals,
    brandId,
    close,
    credentialId,
    db,
    identity: { brandId, organizationId, userId },
    organizationId,
    posts,
    prisma,
    publishJobs,
    publishRequestsFor,
    recorder,
    references,
    seed,
    userId,
  };
}
