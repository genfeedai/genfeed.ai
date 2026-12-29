import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { CampaignTargetsService } from '@api/collections/campaign-targets/services/campaign-targets.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { OutreachCampaignTargetOperationsService } from '@api/collections/outreach-campaigns/services/outreach-campaign-target-operations.service';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import type { OutreachDispatcherService } from '@api/collections/outreach-campaigns/services/outreach-dispatcher.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { CampaignDiscoveryService } from '@api/services/campaign/campaign-discovery.service';
import { CampaignExecutorService } from '@api/services/campaign/campaign-executor.service';
import type { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import type { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import type { SocialMonitorService } from '@api/services/reply-bot/social-monitor.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createSystemWorkflowRunnerMock } from '@api/shared/testing/system-workflow-runner-mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-08T12:00:00Z');
const OWNER = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
const USER = { ...OWNER, id: 'user-1' } as AuthenticatedUser;
const NOT_FOUND = { status: 404 };
const UNAVAILABLE = {
  response: { code: 'outreach_capability.unavailable' },
};
const tweet = (id: number | string) => `https://x.com/genfeedai/status/${id}`;

/** The real campaign services on fake tables, a fake search and a fake writer. */
function createWorld(campaignRow: Row = {}) {
  const tables = createInMemoryTables({
    defaults: { campaignTarget: { scheduleVersion: 1, status: 'PENDING' } },
    relations: {
      campaignTarget: {
        campaign: { from: 'campaignId', table: 'outreachCampaign', to: 'id' },
      },
    },
  });
  const campaign = tables.insert('outreachCampaign', {
    campaignType: 'manual',
    config: {},
    id: 'campaign-1',
    platform: 'twitter',
    ...OWNER,
    ...campaignRow,
  });
  tables.insert('outreachCampaign', { ...OWNER, id: 'other-campaign' });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const logger = createMockLogger();
  const targetsService = new CampaignTargetsService(prisma, logger);
  const campaignsService = new OutreachCampaignsService(
    prisma,
    logger,
    {} as OutreachDispatcherService,
  );

  const social = {
    /** Each search, with how many results it asked for. */
    asked: [] as Array<[string, number]>,
    found: {} as Record<string, string[]>,
  };
  const discovery = new CampaignDiscoveryService(
    logger,
    {
      searchContent: async (
        _platform: string,
        query: string,
        { limit }: { limit: number },
      ) => {
        social.asked.push([query, limit]);
        return (social.found[query] ?? []).map((id) => ({
          authorId: `author-${id}`,
          authorUsername: 'someone',
          contentUrl: tweet(id),
          createdAt: NOW,
          id,
          metrics: { comments: 1, likes: 20, shares: 3 },
          text: `About ${query}`,
        }));
      },
    } as unknown as SocialMonitorService,
    targetsService,
  );

  const writer = { asked: [] as Row[] };
  const executor = new CampaignExecutorService(
    logger,
    campaignsService,
    targetsService,
    {} as CredentialsService,
    {
      generateReply: async (options: Row) => {
        writer.asked.push(options);
        return { text: 'A written reply' };
      },
    } as unknown as ReplyGenerationService,
    {} as BotActionExecutorService,
    createSystemWorkflowRunnerMock() as unknown as SystemWorkflowRunnerService,
  );
  executor.onModuleInit();

  return {
    addTarget: (row: Row = {}) =>
      tables.insert('campaignTarget', {
        campaignId: 'campaign-1',
        data: {},
        organizationId: 'org-1',
        ...row,
      }),
    campaign,
    service: new OutreachCampaignTargetOperationsService(
      targetsService,
      discovery,
      executor,
      campaignsService,
    ),
    social,
    targets: () => tables.table('campaignTarget'),
    writer,
  };
}

type World = ReturnType<typeof createWorld>;
type AddTargets = Parameters<World['service']['addTargets']>[2];

const DISCOVERY = {
  discoveryConfig: {
    excludeAuthors: [],
    keywords: ['ai'],
    maxAgeHours: 24,
    maxEngagement: 1000,
    minEngagement: 0,
  },
};

describe('OutreachCampaignTargetOperationsService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const OPERATIONS: Array<[string, (world: World) => Promise<unknown>]> = [
    [
      'adding targets',
      ({ service }) =>
        service.addTargets('campaign-1', USER, { urls: [tweet(1)] }),
    ],
    [
      'discovering targets',
      ({ service }) =>
        service.discoverTargets('campaign-1', USER, { addToCampaign: true }),
    ],
    [
      'previewing a reply',
      ({ service }) => service.previewReply('campaign-1', 'target-1', USER),
    ],
  ];
  const createReadyWorld = (row: Row = {}) => {
    const world = createWorld({ config: DISCOVERY, ...row });
    world.addTarget({ externalId: 'known', id: 'target-1' });
    world.social.found = { ai: ['1'] };
    return world;
  };
  const expectNothingDone = (world: World) => {
    expect(world.targets()).toHaveLength(1);
    expect(world.social.asked).toEqual([]);
    expect(world.writer.asked).toEqual([]);
  };

  it.each(
    [
      ...OPERATIONS,
      [
        'listing targets',
        ({ service }: World) =>
          service.getTargets('campaign-1', USER, { limit: 20, page: 1 }),
      ] as (typeof OPERATIONS)[number],
    ].flatMap(([name, run]) =>
      [
        { brandId: 'brand-2' },
        { id: 'campaign-2' },
        { isDeleted: true },
        { organizationId: 'org-2' },
      ].map((row): [string, Row, typeof run] => [name, row, run]),
    ),
  )('%s does not find a campaign with %j', async (_name, row, run) => {
    const world = createReadyWorld(row);
    await expect(run(world)).rejects.toMatchObject(NOT_FOUND);
    expectNothingDone(world);
  });

  it.each(OPERATIONS)(
    '%s is refused on a platform we cannot use',
    async (_name, run) => {
      const world = createReadyWorld({ platform: 'reddit' });
      await expect(run(world)).rejects.toMatchObject(UNAVAILABLE);
      expectNothingDone(world);
    },
  );

  describe('adding links', () => {
    it('adds each post once and counts the rest as skipped', async () => {
      const { addTarget, campaign, service, targets } = createWorld({
        config: { totalTargets: 4 },
      });
      addTarget({ externalId: '2' });
      // Known elsewhere, or no longer known here: these are new again.
      addTarget({ campaignId: 'campaign-2', externalId: '3' });
      addTarget({ externalId: '4', isDeleted: true });
      const before = targets().length;

      await expect(
        service.addTargets('campaign-1', USER, {
          urls: [
            tweet(1),
            'https://twitter.com/genfeedai/status/1',
            'not-a-url',
            tweet(2),
            tweet(3),
            tweet(4),
          ],
        }),
      ).resolves.toEqual({ added: 3, skipped: 3 });

      expect(targets().slice(before)).toMatchObject(
        ['1', '3', '4'].map((id) => ({
          campaignId: 'campaign-1',
          data: {
            contentUrl: tweet(id),
            discoverySource: 'manual',
            platform: 'twitter',
            targetType: 'tweet',
          },
          externalId: id,
          organizationId: 'org-1',
          status: 'PENDING',
        })),
      );
      expect(campaign.config).toEqual({ totalTargets: 7 });
    });

    it('keeps the date of the post, which its id tells', async () => {
      const { service, targets } = createWorld();
      await service.addTargets('campaign-1', USER, {
        // The last is no real id: it is kept without a date.
        urls: [tweet('1460323737035677698'), tweet('9'.repeat(30))],
      });
      const [real, unreal] = targets().map(({ data }) => data as Row);
      expect(real.contentCreatedAt).toMatch(/^2021-11-15T19:0/);
      expect(unreal).not.toHaveProperty('contentCreatedAt');
    });

    it('adds none when one is on another platform', async () => {
      const { service, targets } = createWorld();
      await expect(
        service.addTargets('campaign-1', USER, {
          urls: [tweet(1), 'https://reddit.com/r/test/comments/abc123/title'],
        }),
      ).rejects.toMatchObject({
        response: { code: 'outreach_capability.target_platform_mismatch' },
      });
      expect(targets()).toEqual([]);
    });

    it.each([{}, { targetType: 'dm_recipient' }])(
      'adds nothing for %j without a list',
      async (body) => {
        const { service, targets } = createWorld({
          campaignType: 'dm_outreach',
        });
        await expect(
          service.addTargets('campaign-1', USER, body as AddTargets),
        ).resolves.toEqual({ added: 0, skipped: 0 });
        expect(targets()).toEqual([]);
      },
    );
  });

  describe('adding people to message', () => {
    const add = (world: World, usernames: string[]) =>
      world.service.addTargets('campaign-1', USER, {
        targetType: 'dm_recipient',
        usernames,
      } as AddTargets);

    it('adds each person once, however the name is written', async () => {
      const world = createWorld({ campaignType: 'dm_outreach' });
      world.addTarget({ externalId: 'bob' });
      await expect(
        add(world, [' @Alice ', 'alice', '', ' @ ', '@Bob']),
      ).resolves.toEqual({ added: 1, skipped: 1 });
      expect(world.targets().slice(1)).toMatchObject([
        {
          campaignId: 'campaign-1',
          data: {
            contentUrl: 'https://x.com/alice',
            discoverySource: 'manual',
            platform: 'twitter',
            recipientUsername: 'alice',
            targetType: 'dm_recipient',
          },
          externalId: 'alice',
          organizationId: 'org-1',
          status: 'PENDING',
        },
      ]);
    });

    it('is refused in a campaign that posts replies', async () => {
      const world = createWorld();
      await expect(add(world, ['alice'])).rejects.toMatchObject({
        message: 'Campaign is not a DM outreach campaign',
        status: 400,
      });
      expect(world.targets()).toEqual([]);
    });
  });

  it.each([
    ['not-a-url', { valid: false }],
    [
      tweet(123),
      {
        externalId: '123',
        platform: 'twitter',
        targetType: 'tweet',
        valid: true,
      },
    ],
    [
      'https://reddit.com/r/test/comments/abc123/title/def456',
      {
        externalId: 'def456',
        platform: 'reddit',
        targetType: 'reddit_comment',
        valid: true,
      },
    ],
  ])('reads the link %s', (url, expected) => {
    expect(createWorld().service.parseUrl(url)).toEqual(expected);
  });

  describe('listing targets', () => {
    it('gives one page, oldest first, with counts for the whole campaign', async () => {
      const { addTarget, service } = createWorld();
      for (const [index, status] of [
        'SENT',
        'PENDING',
        'PENDING',
        'PENDING',
      ].entries())
        addTarget({
          createdAt: new Date(NOW.getTime() - index),
          data: { authorUsername: `author-${index}` },
          id: `target-${index}`,
          status,
        });
      addTarget({ campaignId: 'campaign-2' });
      addTarget({ isDeleted: true });
      const meta = { statusCounts: { PENDING: 3, SENT: 1 } };

      const page = await service.getTargets('campaign-1', USER, {
        limit: 2,
        page: 2,
      });
      expect(page).toMatchObject({
        data: [
          { authorUsername: 'author-1', id: 'target-1' },
          { authorUsername: 'author-0', id: 'target-0' },
        ],
        links: {
          pagination: {
            hasNext: false,
            hasPrev: true,
            limit: 2,
            page: 2,
            pages: 2,
            total: 4,
          },
        },
      });
      expect(page.meta).toEqual(meta);

      const sent = await service.getTargets('campaign-1', USER, {
        limit: 2,
        page: 1,
        status: 'SENT',
      } as Parameters<typeof service.getTargets>[2]);
      expect(sent.data.map(({ id }) => id)).toEqual(['target-0']);
      expect(sent.meta).toEqual(meta);
    });

    it('reads another organization only when that was allowed', async () => {
      const { addTarget, service } = createWorld({
        brandId: 'brand-2',
        organizationId: 'org-2',
      });
      addTarget({ id: 'theirs', organizationId: 'org-2' });
      const list = (brandId?: string) =>
        service.getTargets(
          'campaign-1',
          USER,
          { limit: 20, page: 1 },
          {
            brandId,
            isOrganizationOverride: true,
            organizationId: 'org-2',
          },
        );
      for (const brandId of ['brand-2', undefined])
        expect((await list(brandId)).data).toMatchObject([{ id: 'theirs' }]);
      await expect(list('brand-1')).rejects.toMatchObject(NOT_FOUND);
    });
  });

  describe('discovering targets', () => {
    it('shows what it found without adding it', async () => {
      const { addTarget, service, social, targets } = createWorld({
        config: DISCOVERY,
      });
      addTarget({ externalId: '1' });
      social.found = { ai: ['1', '2'] };
      await expect(
        service.discoverTargets('campaign-1', USER, {}),
      ).resolves.toMatchObject({
        added: 0,
        discovered: 1,
        targets: [{ contentText: 'About ai', externalId: '2' }],
      });
      expect(social.asked).toEqual([['ai', 50]]);
      expect(targets()).toHaveLength(1);
    });

    it('adds what it found when asked to', async () => {
      const { campaign, service, social, targets } = createWorld({
        config: DISCOVERY,
      });
      social.found = { ai: ['1', '2', '3'] };
      await expect(
        service.discoverTargets('campaign-1', USER, {
          addToCampaign: true,
          limit: 2,
        }),
      ).resolves.toEqual({ added: 2, discovered: 2, targets: [] });
      expect(social.asked).toEqual([['ai', 2]]);
      expect(targets()).toMatchObject([
        {
          campaignId: 'campaign-1',
          data: {
            authorUsername: 'someone',
            contentUrl: tweet(1),
            discoverySource: 'keyword_search',
            matchedKeyword: 'ai',
          },
          externalId: '1',
          organizationId: 'org-1',
        },
        { externalId: '2' },
      ]);
      expect(campaign.config).toMatchObject({ totalTargets: 2 });
    });

    it('adds nothing when it found nothing', async () => {
      const { service } = createWorld({ config: DISCOVERY });
      await expect(
        service.discoverTargets('campaign-1', USER, { addToCampaign: true }),
      ).resolves.toEqual({ added: 0, discovered: 0, targets: [] });
    });

    it('asks for something to look for first', async () => {
      const { service } = createWorld();
      await expect(
        service.discoverTargets('campaign-1', USER, {}),
      ).rejects.toMatchObject({
        message:
          'Campaign has no discovery configuration. Add keywords, hashtags, or subreddits first.',
        status: 400,
      });
    });
  });

  describe('previewing a reply', () => {
    const data = { authorUsername: 'ann', contentText: 'Hello' };

    it('writes it for the post and sends nothing', async () => {
      const { addTarget, service, targets, writer } = createWorld();
      addTarget({ data, id: 'target-1' });
      const before = structuredClone(targets());
      await expect(
        service.previewReply('campaign-1', 'target-1', USER),
      ).resolves.toMatchObject({
        replyText: 'A written reply',
        target: { ...data, id: 'target-1' },
      });
      expect(writer.asked).toMatchObject([
        {
          organizationId: 'org-1',
          tweetAuthor: 'ann',
          tweetContent: 'Hello',
          userId: 'user-1',
        },
      ]);
      expect(targets()).toEqual(before);
    });

    it('fills in the template of the campaign', async () => {
      const { addTarget, service, writer } = createWorld({
        config: { aiConfig: { templateText: 'Hi {{author}}: {{content}}' } },
      });
      addTarget({ data, id: 'target-1' });
      await expect(
        service.previewReply('campaign-1', 'target-1', USER),
      ).resolves.toMatchObject({ replyText: 'Hi ann: Hello' });
      expect(writer.asked).toEqual([]);
    });

    it.each([
      { campaignId: 'other-campaign' },
      { id: 'target-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
    ])('does not find a target with %j', async (row) => {
      const { addTarget, service, writer } = createWorld();
      addTarget({ id: 'target-1', ...row });
      await expect(
        service.previewReply('campaign-1', 'target-1', USER),
      ).rejects.toMatchObject(NOT_FOUND);
      expect(writer.asked).toEqual([]);
    });
  });
});
