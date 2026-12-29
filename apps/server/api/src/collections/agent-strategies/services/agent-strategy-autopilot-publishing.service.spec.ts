import {
  BRAND,
  createAutopilotWorld,
  ORG,
  STRATEGY,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.world.testing';
import {
  AgentAutonomyMode,
  BrandOsRevisionStatus,
  CredentialPlatform,
  Platform,
} from '@genfeedai/contracts';
import { createDefaultBrandPublishPolicy } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import { applyExpertPublishApprovalDefault } from '@genfeedai/contracts/constants';

vi.unmock('@genfeedai/prisma');

type World = ReturnType<typeof createAutopilotWorld>;

/** A run with one text opportunity, ready to be written and published. */
function queued(options?: Parameters<typeof createAutopilotWorld>[0]) {
  const world = createAutopilotWorld(options);
  world.queue();
  return world;
}

function expectReviewWithoutScheduling(world: World, reason: string) {
  expect(world.scheduled()).toEqual([]);
  expect(world.reviews).toMatchObject([
    {
      input: {
        agentStrategyId: STRATEGY,
        brandId: BRAND,
        items: [{ sourceWorkflowId: STRATEGY }],
      },
      organizationId: ORG,
    },
  ]);
  expect(world.opportunities()[0]).toMatchObject({
    decisionReason: expect.stringContaining(reason),
    status: 'approved',
  });
}

function withBrandPolicy(world: World, policy: Record<string, unknown>) {
  world.tables.insert('brandOsRevision', {
    brandId: BRAND,
    content: { policy: { ...createDefaultBrandPublishPolicy(), ...policy } },
    organizationId: ORG,
    status: BrandOsRevisionStatus.APPROVED,
  });
}

describe('what an autopilot run publishes', () => {
  it('schedules a strong draft on the connected account', async () => {
    const world = queued();

    await expect(world.run()).resolves.toMatchObject({
      contentGenerated: 1,
      creditsUsed: 10,
    });

    expect(world.scheduled()).toMatchObject([
      {
        credentialId: 'credential-twitter',
        description: 'Strong post draft. Reply with yours.',
        platform: Platform.TWITTER,
      },
    ]);
    expect(world.opportunities()[0]).toMatchObject({
      metadata: { postIds: ['draft-1'] },
      status: 'approved',
    });
    expect(world.reviews).toEqual([]);
  });

  it('publishes one post per connected account, sharing one group', async () => {
    const world = queued();
    world.tables.insert('credential', {
      brandId: BRAND,
      id: 'credential-second',
      isConnected: true,
      organizationId: ORG,
      platform: 'TWITTER',
    });

    await world.run();

    const posts = world.scheduled();
    expect(posts.map((post) => post.credentialId).sort()).toEqual([
      'credential-second',
      'credential-twitter',
    ]);
    expect(new Set(posts.map((post) => post.description)).size).toBe(2);
    expect(new Set(posts.map((post) => post.groupId)).size).toBe(1);
  });

  it('holds everything when the text written for another account fails the gate', async () => {
    const world = queued();
    world.tables.insert('credential', {
      brandId: BRAND,
      id: 'credential-second',
      isConnected: true,
      organizationId: ORG,
      platform: 'TWITTER',
    });
    world.scorer.scores = [95, 95, 20];

    await expect(world.run()).rejects.toThrow(
      'Account-specific content failed',
    );

    expect(world.scheduled()).toEqual([]);
    expect(world.opportunities()[0]).toMatchObject({ status: 'held' });
  });

  it.each([
    ['an Expert Path brand', applyExpertPublishApprovalDefault(undefined)],
    ['a brand requiring approval', { enabled: true, isApprovalRequired: true }],
    ['a brand without auto-publish', { enabled: false }],
  ])('sends the draft of %s to review', async (_label, brandAutoPublish) => {
    const world = queued({ brandAutoPublish: { ...brandAutoPublish } });

    await world.run();

    expectReviewWithoutScheduling(world, 'Brand auto-publish is disabled.');
  });

  it('sends the draft to review when its channel went back to supervised', async () => {
    const world = queued({
      publishPolicy: {
        platformStates: {
          [Platform.TWITTER]: {
            approvalStreak: 0,
            autoPublishEnabled: false,
          },
        },
      },
    });

    await world.run();

    expectReviewWithoutScheduling(
      world,
      'Autonomy mode requires human approval.',
    );
  });

  it('sends a draft below the brand Policy minimum score to review', async () => {
    const world = queued();
    withBrandPolicy(world, { minQualityScore: 99 });

    await world.run();

    expectReviewWithoutScheduling(world, 'Brand Policy requires review');
  });

  it('publishes a draft that meets the brand Policy minimum score', async () => {
    const world = queued();
    withBrandPolicy(world, { minQualityScore: 50 });

    await world.run();

    expect(world.scheduled()).toHaveLength(1);
    expect(world.reviews).toEqual([]);
  });

  it('sends the draft to review when the account is not connected', async () => {
    const world = queued({ platforms: [] });

    await world.run();

    expectReviewWithoutScheduling(world, 'no connected credential');
  });

  it('keeps a supervised strategy in review, with the gate score and reasons', async () => {
    const world = queued({
      config: { autonomyMode: AgentAutonomyMode.SUPERVISED },
      publishPolicy: { autoPublishEnabled: false },
    });
    world.scorer.scores = [88];

    await world.run();

    expect(world.scheduled()).toEqual([]);
    expect(world.reviews[0].input.items).toMatchObject([
      {
        gateOverallScore: 88,
        gateReasons: [
          'Post cleared the autopilot quality gate.',
          'Draft includes a visible call-to-action for traffic intent.',
        ],
        opportunitySourceType: 'evergreen',
        opportunityTopic: 'AI hooks',
        postId: 'draft-1',
        sourceActionId: world.opportunities()[0].id,
      },
    ]);
    expect(world.post('draft-1')?.targetSettings).toMatchObject({
      generation: {
        metadata: {
          reviewItemId: 'batch-1-item',
          reviewPostId: 'batch-1-post',
          reviewTurboRunId: 'batch-1',
        },
      },
    });
    expect(world.activities).toMatchObject([
      { brandId: BRAND, entityId: 'batch-1-post', organizationId: ORG },
    ]);
  });

  it('rewrites a weak draft once and publishes the version that passes', async () => {
    const world = queued();
    world.scorer.scores = [65, 95];

    await world.run();

    // A stand-alone post has no length to aim for.
    expect(world.scorer.rewrites).toMatchObject([
      { maxLength: undefined, platform: 'twitter' },
    ]);
    expect(world.scheduled()).toMatchObject([
      { description: 'Revised post. Reply with yours.' },
    ]);
  });

  it('discards a draft that is still weak after the rewrite', async () => {
    const world = queued();
    world.scorer.scores = [60, 62];

    await expect(world.run()).resolves.toMatchObject({ contentGenerated: 1 });

    expect(world.scorer.rewrites).toHaveLength(1);
    expect(world.post('draft-1')).toMatchObject({
      reviewDecision: 'REJECTED',
      reviewFeedback: expect.stringContaining('quality score'),
    });
    expect(world.opportunities()[0]).toMatchObject({ status: 'discarded' });
    expect(world.scheduled()).toEqual([]);
    expect(world.reports()).toHaveLength(1);
  });

  it('shortens an over-length X draft once and publishes what fits', async () => {
    const world = queued();
    world.writer.text = `Hook line. ${'a'.repeat(25_000)}`;
    world.scorer.rewrite = 'Hook line. Short enough for X. Reply below.';

    await world.run();

    expect(world.scorer.rewrites).toMatchObject([
      { maxLength: 25_000, platform: 'twitter' },
    ]);
    expect(world.scheduled()).toMatchObject([
      { description: 'Hook line. Short enough for X. Reply below.' },
    ]);
  });

  it('hands a draft that stays too long to a person instead of rejecting it', async () => {
    const world = queued();
    world.writer.text = `Hook line. ${'a'.repeat(25_000)}`;
    world.scorer.rewrite = `Still long. ${'b'.repeat(25_000)}`;

    await world.run();

    expectReviewWithoutScheduling(world, 'the twitter limit is 25000');
    expect(world.reviews[0].input.items).toMatchObject([
      { caption: world.scorer.rewrite, postId: 'draft-1' },
    ]);
    expect(world.post('draft-1')?.reviewDecision).toBeNull();
  });

  describe('images', () => {
    function imageRun(score: number) {
      const world = createAutopilotWorld({
        platforms: [CredentialPlatform.INSTAGRAM],
      });
      world.queue({
        estimatedCreditCost: 24,
        formatCandidates: ['image'],
        platformCandidates: ['instagram'],
        sourceType: 'trend',
        topic: 'Product hero',
      });
      world.writer.media = ['https://cdn.example.com/image.png'];
      world.scorer.imageScore = score;
      return world;
    }

    it('rejects and holds a weak image', async () => {
      const world = imageRun(50);

      await world.run();

      expect(world.post('draft-1')).toMatchObject({
        reviewDecision: 'REJECTED',
      });
      expect(world.opportunities()[0]).toMatchObject({ status: 'held' });
      expect(world.reviews).toEqual([]);
    });

    it('hands a strong image to review and never publishes it itself', async () => {
      const world = imageRun(91);

      await world.run();

      expect(world.scheduled()).toEqual([]);
      expect(world.reviews[0].input.items).toMatchObject([
        {
          gateOverallScore: 91,
          gateReasons: ['Image cleared the autopilot quality gate.'],
          mediaUrl: 'https://cdn.example.com/image.png',
          opportunitySourceType: 'trend',
          postId: 'draft-1',
        },
      ]);
    });
  });

  describe('cadence runs', () => {
    // One post a week, so the run takes only the queued opportunity.
    const cadence = {
      postsPerWeek: 1,
      publishingCeilingPerWeek: 7,
      readyDraftReserve: 0,
    };

    it('writes an X thread and publishes it from one account as one post', async () => {
      const world = queued({
        config: { ...cadence, contentMix: { threadPercent: 100 } },
      });
      const generator = world.createGenerator({
        replies: ['Second point', 'Third point'],
        text: 'Hook post: reply if this helps',
      });

      await world.run(generator);

      expect(generator.calls).toMatchObject([
        { format: 'thread', platform: 'twitter' },
      ]);
      const roots = world.scheduled().filter((post) => !post.parentId);
      expect(roots).toMatchObject([
        {
          credentialId: 'credential-twitter',
          description: 'Hook post: reply if this helps',
          id: 'generated-1',
        },
      ]);
      expect(world.reviews).toEqual([]);
    });

    it('sends a thread with an over-length reply to review', async () => {
      const world = queued({
        config: { ...cadence, contentMix: { threadPercent: 100 } },
      });

      await world.run(world.createGenerator({ replies: ['a'.repeat(30_000)] }));

      expectReviewWithoutScheduling(world, 'Thread post 2 is 30000 characters');
    });

    it('scores each adapted account caption and counts what that cost', async () => {
      const world = queued({ config: cadence });
      world.tables.insert('credential', {
        brandId: BRAND,
        id: 'credential-second',
        isConnected: true,
        organizationId: ORG,
        platform: 'TWITTER',
      });
      const generator = world.createGenerator({ evaluationCredits: 1 });

      await expect(world.run(generator)).resolves.toMatchObject({
        creditsUsed: 4,
      });

      // The draft is scored once; only the adapted caption is scored again.
      expect(generator.evaluated).toEqual([
        undefined,
        'Adapted post. Reply with yours.',
      ]);
      expect(world.scorer.scored).toEqual([]);
    });
  });
});
