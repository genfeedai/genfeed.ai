import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import {
  createEmailWorld,
  later,
  NOW,
} from '@api/services/email-performance/email-performance.world.testing';
import { EmailProductSignalsService } from '@api/services/email-product-signals/email-product-signals.service';
import {
  EMAIL_CONVERSION_ACCEPTED_LOOKBACK_MS,
  EMAIL_SIGNAL_ACTIONS,
} from '@api/services/email-product-signals/email-product-signals.workflow';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CreditTransactionCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

vi.unmock('@genfeedai/prisma');

const MINUTE = 60_000;
const DAY = 86_400_000;
const CHECKOUT = 'stripe-checkout-session:organization-payment';

type Action = (request: {
  context: { organizationId: string };
}) => Promise<{ count: number }>;

function createWorld() {
  const world = createEmailWorld();
  const { insert, table } = world.tables;
  Object.assign(table('organization')[0], {
    slug: 'creator workspace',
    userId: 'owner-1',
  });
  insert('brand', { id: 'brand-1', label: 'My Brand', slug: 'brand name' });

  const actions = new Map<string, Action>();
  new EmailProductSignalsService(
    world.prisma,
    world.service,
    asConfigService(world.config),
    {
      registerAction: (id: string, action: Action) => actions.set(id, action),
    } as unknown as SystemWorkflowRunnerService,
    new EmailMediaUrlService(
      asConfigService({
        ingredientsEndpoint: 'https://cdn.example.test',
        isAuthorizedMediaDeliveryEnabled: false,
      }),
      world.prisma,
      {} as unknown as MediaUrlService,
      createMockLogger(),
      {} as unknown as FilesClientService,
    ),
  ).onModuleInit();
  /** Runs one step as the email workflow does, for one organization. */
  const run = async (id: string, organizationId = 'org-1') =>
    (await actions.get(id)?.({ context: { organizationId } }))?.count;

  return {
    ...world,
    /** Adds a video that took three minutes and finished a minute ago. */
    addAsset: (id: string, values: Row = {}) =>
      insert('ingredient', {
        brandId: 'brand-1',
        category: 'VIDEO',
        generationCompletedAt: later(-MINUTE),
        generationStartedAt: later(-4 * MINUTE),
        id,
        organizationId: 'org-1',
        parentId: null,
        status: 'GENERATED',
        userId: 'user-1',
        ...values,
      }),
    addPurchase: (id: string, values: Row = {}) =>
      insert('creditTransaction', {
        actorUserId: 'user-1',
        amount: 5000,
        category: CreditTransactionCategory.ADD,
        createdAt: later(-MINUTE),
        id,
        organizationId: 'org-1',
        referenceId: 'checkout-1',
        referenceType: CHECKOUT,
        ...values,
      }),
    checkpoints: () =>
      table('emailSignalCheckpoint').map(({ scannedThrough, stream }) => [
        stream,
        scannedThrough,
      ]),
    conversions: (organizationId?: string) =>
      run(EMAIL_SIGNAL_ACTIONS.CONVERSIONS, organizationId),
    converted: () =>
      table('emailConversion').map(({ goal, sourceId }) => [goal, sourceId]),
    generations: (organizationId?: string) =>
      run(EMAIL_SIGNAL_ACTIONS.GENERATIONS, organizationId),
    receipts: (organizationId?: string) =>
      run(EMAIL_SIGNAL_ACTIONS.RECEIPTS, organizationId),
    /** The stored emails: to whom each goes, and what it is about. */
    stored: () =>
      table('notificationEvent').map(({ payload, sourceId }, index) => {
        const { html, policyData, subject } = payload as Row;
        const { topic, userId } = table('notificationDelivery')[index];
        const { destinationUrl, templateKey } = table('emailMessage')[index];
        return {
          destinationUrl,
          html,
          policyData,
          sourceId,
          subject,
          templateKey,
          topic,
          userId,
        };
      }),
  };
}

const about = (world: ReturnType<typeof createWorld>) =>
  world
    .stored()
    .map(
      ({ policyData }) =>
        (policyData as Row).assetId ?? (policyData as Row).transactionId,
    );

describe('EmailProductSignalsService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('sends nothing from a self-hosted installation', async () => {
    vi.stubEnv('GENFEED_CLOUD', '');
    const world = createWorld();
    world.addAsset('video');
    world.addPurchase('purchase');
    world.addMessage({ goal: 'generate_content' });
    world.addClick({ occurredAt: later(-2 * MINUTE) });

    await expect(world.generations()).resolves.toBe(0);
    await expect(world.receipts()).resolves.toBe(0);
    await expect(world.conversions()).resolves.toBe(0);

    expect(world.stored()).toEqual([]);
    expect(world.converted()).toEqual([]);
    expect(world.checkpoints()).toEqual([]);
  });

  describe('generation emails', () => {
    it('tell the creator that a long generation is ready', async () => {
      const world = createWorld();
      world.addAsset('video/1');

      await expect(world.generations()).resolves.toBe(1);

      const [email] = world.stored();
      expect(email).toMatchObject({
        destinationUrl:
          'https://app.example.test/creator%20workspace/brand%20name/library/assets?type=video&asset=video%2F1',
        policyData: {
          assetId: 'video/1',
          completedAt: later(-MINUTE).toISOString(),
          status: 'GENERATED',
        },
        sourceId: `generation-video/1-GENERATED-${later(-MINUTE).toISOString()}`,
        subject: 'Your content is ready',
        templateKey: 'generation-ready',
        topic: 'generation.status',
        userId: 'user-1',
      });
      expect(email.html).toContain('My Brand');
      expect(email.html).toContain('View content');
      expect(email.html).toContain('https://cdn.example.test/thumbnails/video');
      expect(email.html).toContain(world.token());
      expect(email.html).not.toContain('__email_action__');
      expect(email.html).not.toContain('{{emailActionUrl}}');
      expect(world.token()).not.toBe('');
    });

    it('say that a long generation failed', async () => {
      const world = createWorld();
      world.addAsset('video', { status: 'FAILED' });

      await world.generations();

      const [email] = world.stored();
      expect(email).toMatchObject({
        policyData: { status: 'FAILED' },
        subject: 'Your generation needs attention',
        templateKey: 'generation-failed',
      });
      expect(email.html).toContain('could not finish');
      expect(email.html).toContain('Review generation');
    });

    it('show an image as it is, and a sign for sound', async () => {
      const world = createWorld();
      world.addAsset('image', { category: 'IMAGE' });
      world.addAsset('music', { category: 'MUSIC' });

      await world.generations();

      const [image, music] = world.stored();
      expect(image.html).toContain('https://cdn.example.test/images/image');
      expect(music.html).not.toContain('https://cdn.example.test/');
      // The bars of the sound wave that stands in for a picture.
      expect(music.html).toContain('width:5px');
      expect(image.html).not.toContain('width:5px');
    });

    it.each<[string, Row]>([
      ['was quick', { generationStartedAt: later(-2 * MINUTE) }],
      ['is still running', { status: 'PROCESSING' }],
      ['is a part of another asset', { parentId: 'video' }],
      ['is deleted', { isDeleted: true }],
      ['is of another organization', { organizationId: 'org-2' }],
      ['has no creator', { userId: null }],
      ['has no brand', { brandId: null }],
      [
        'finished before the last day',
        {
          generationCompletedAt: later(-DAY - 1),
          generationStartedAt: later(-2 * DAY),
        },
      ],
    ])('are not sent when the asset %s', async (_case, values) => {
      const world = createWorld();
      world.addAsset('video', values);

      await expect(world.generations()).resolves.toBe(0);
      expect(world.stored()).toEqual([]);
    });

    it('catch up after an outage, from where the last run stopped', async () => {
      const world = createWorld();
      world.tables.insert('emailSignalCheckpoint', {
        organizationId: 'org-1',
        scannedThrough: later(-8 * DAY),
        stream: 'generation',
      });
      const finished = (ms: number) => ({
        generationCompletedAt: later(ms),
        generationStartedAt: later(ms - 5 * MINUTE),
      });
      world.addAsset('during', finished(-7 * DAY));
      world.addAsset('before', finished(-8 * DAY - 1));

      await world.generations();

      expect(about(world)).toEqual(['during']);
      expect(world.checkpoints()).toEqual([['generation', NOW]]);
    });

    it('go out for every asset, however many there are', async () => {
      const world = createWorld();
      const ids = Array.from(
        { length: 101 },
        (_, index) => `video-${String(index).padStart(3, '0')}`,
      );
      for (const id of ids) world.addAsset(id);

      await expect(world.generations()).resolves.toBe(101);

      expect(about(world)).toEqual(ids);
    });

    it('are tried again when storing one fails, and none goes out twice', async () => {
      const world = createWorld();
      world.addAsset('video-1');
      world.addAsset('video-2');
      // The database goes away once the first email is stored.
      world.queue.onAdd = () => {
        world.transactionErrors.push(new Error('Connection lost'));
      };

      await expect(world.generations()).rejects.toThrow('Connection lost');
      expect(about(world)).toEqual(['video-1']);
      expect(world.checkpoints()).toEqual([]);

      world.queue.onAdd = () => undefined;
      await world.generations();
      await world.generations();
      expect(about(world)).toEqual(['video-1', 'video-2']);
    });

    it('never move the mark of a later run back', async () => {
      const world = createWorld();
      world.tables.insert('emailSignalCheckpoint', {
        organizationId: 'org-1',
        scannedThrough: later(MINUTE),
        stream: 'generation',
      });

      await world.generations();

      expect(world.checkpoints()).toEqual([['generation', later(MINUTE)]]);
    });
  });

  describe('receipts', () => {
    it('go to who paid, or else to the owner', async () => {
      const world = createWorld();
      world.addPurchase('purchase-1');
      world.addPurchase('purchase-2', { actorUserId: null });

      await expect(world.receipts()).resolves.toBe(2);

      const [first, second] = world.stored();
      expect(first).toMatchObject({
        policyData: { transactionId: 'purchase-1' },
        sourceId: 'purchase-purchase-1',
        subject: 'Your Genfeed credits are available',
        templateKey: 'credit-purchase-confirmation',
        topic: 'billing.receipt',
        userId: 'user-1',
      });
      expect(first.destinationUrl).toContain('/creator%20workspace/');
      expect(first.html).toContain('5,000');
      expect(first.html).toContain(world.token());
      expect(first.html).not.toContain('__email_action__');
      expect(second).toMatchObject({
        policyData: { transactionId: 'purchase-2' },
        userId: 'owner-1',
      });
      expect(world.checkpoints()).toEqual([['receipt', NOW]]);
    });

    it.each<[string, Row]>([
      ['was given for free', { referenceType: 'admin-grant' }],
      ['has no payment', { referenceId: null }],
      [
        'was for something else',
        { referenceType: 'stripe-checkout-session:other' },
      ],
      ['took credits away', { amount: -5000 }],
      ['is a debit', { category: CreditTransactionCategory.DEDUCT }],
      ['is deleted', { isDeleted: true }],
      ['is of another organization', { organizationId: 'org-2' }],
      ['is from before the last day', { createdAt: later(-DAY - 1) }],
      ['is left for the next run', { createdAt: NOW }],
    ])('are not sent for a row that %s', async (_case, values) => {
      const world = createWorld();
      world.addPurchase('purchase', values);

      await expect(world.receipts()).resolves.toBe(0);
      expect(world.stored()).toEqual([]);
    });

    it('are tried again when storing one fails', async () => {
      const world = createWorld();
      world.addPurchase('purchase');
      world.transactionErrors.push(new Error('Connection lost'));

      await expect(world.receipts()).rejects.toThrow('Connection lost');
      expect(world.checkpoints()).toEqual([]);

      await expect(world.receipts()).resolves.toBe(1);
      expect(about(world)).toEqual(['purchase']);
    });

    it('go out for every purchase, however many there are', async () => {
      const world = createWorld();
      for (let index = 0; index < 101; index += 1)
        world.addPurchase(`purchase-${String(index).padStart(3, '0')}`);

      await expect(world.receipts()).resolves.toBe(101);
    });

    it('are not for an organization that is gone', async () => {
      const world = createWorld();
      world.addPurchase('purchase');
      world.tables.table('organization')[0].isDeleted = true;

      await expect(world.receipts()).resolves.toBe(0);
      expect(world.checkpoints()).toEqual([]);
    });
  });

  describe('what an email led to', () => {
    /** Somebody got an email with this goal a day ago and clicked it. */
    function createClickedWorld(goal: string) {
      const world = createWorld();
      world.addMessage({ acceptedAt: later(-DAY), goal });
      world.addClick({ occurredAt: later(-DAY) });
      return world;
    }
    const own = { organizationId: 'org-1', userId: 'user-1' };
    /** For each goal: its table, the column with the time, and a row that counts. */
    const GOALS: Array<[string, string, string, string, Row]> = [
      [
        'generate_content',
        'ingredient',
        'ingredient/done',
        'generationCompletedAt',
        { ...own, parentId: null, status: 'GENERATED' },
      ],
      [
        'generate_content',
        'article',
        'article/done',
        'generationCompletedAt',
        own,
      ],
      [
        'connect_account',
        'credential',
        'credential/done',
        'connectedAt',
        { ...own, isConnected: true },
      ],
      [
        'publish_content',
        'post',
        'post/done',
        'publishedAt',
        { ...own, targetExecutionState: TargetExecutionState.PUBLISHED },
      ],
      [
        'buy_credits',
        'creditTransaction',
        'credit/done',
        'createdAt',
        {
          actorUserId: 'user-1',
          amount: 5000,
          category: CreditTransactionCategory.ADD,
          organizationId: 'org-1',
          referenceId: 'checkout-1',
          referenceType: CHECKOUT,
        },
      ],
    ];

    it.each(GOALS)('%s: counts a finished %s once', async (...goalCase) => {
      const [goal, table, sourceId, time, row] = goalCase;
      const world = createClickedWorld(goal);
      const add = (id: string, change: Row) =>
        world.tables.insert(table, {
          id,
          [time]: later(-MINUTE),
          ...row,
          ...change,
        });
      add('done', {});
      add('deleted', { isDeleted: true });
      add('foreign', { organizationId: 'org-2' });
      add('of-a-colleague', { actorUserId: 'user-2', userId: 'user-2' });
      add('before-the-click', { [time]: later(-DAY - 1) });
      add('too-long-ago', { [time]: later(-7 * DAY - 1) });

      await expect(world.conversions()).resolves.toBe(1);
      await world.conversions();

      expect(world.converted()).toEqual([[goal, sourceId]]);
    });

    it.each<[string, string, string, Row]>([
      [
        'a failed generation',
        'generate_content',
        'ingredient',
        {
          generationCompletedAt: later(-MINUTE),
          parentId: null,
          status: 'FAILED',
        },
      ],
      [
        'a part of an asset',
        'generate_content',
        'ingredient',
        {
          generationCompletedAt: later(-MINUTE),
          parentId: 'asset',
          status: 'GENERATED',
        },
      ],
      [
        'a disconnected account',
        'connect_account',
        'credential',
        {
          connectedAt: later(-MINUTE),
          isConnected: false,
        },
      ],
      [
        'a post that failed',
        'publish_content',
        'post',
        {
          publishedAt: later(-MINUTE),
          targetExecutionState: TargetExecutionState.FAILED,
        },
      ],
      [
        'free credits',
        'buy_credits',
        'creditTransaction',
        {
          actorUserId: 'user-1',
          amount: 5000,
          category: CreditTransactionCategory.ADD,
          createdAt: later(-MINUTE),
          referenceType: 'admin-grant',
        },
      ],
      [
        'a purchase, for another goal',
        'connect_account',
        'creditTransaction',
        {
          actorUserId: 'user-1',
          amount: 5000,
          category: CreditTransactionCategory.ADD,
          createdAt: later(-MINUTE),
          referenceId: 'checkout-1',
          referenceType: CHECKOUT,
        },
      ],
    ])('does not count %s', async (_case, goal, table, row) => {
      const world = createClickedWorld(goal);
      world.tables.insert(table, { ...own, ...row });

      await expect(world.conversions()).resolves.toBe(0);
      expect(world.converted()).toEqual([]);
    });

    it.each<[string, Row]>([
      ['has no goal', { goal: null }],
      ['was never accepted', { acceptedAt: null }],
      ['is deleted', { isDeleted: true }],
      [
        'is too old',
        { acceptedAt: later(-EMAIL_CONVERSION_ACCEPTED_LOOKBACK_MS - 1) },
      ],
    ])('is not looked up for an email that %s', async (_case, values) => {
      const world = createClickedWorld('generate_content');
      world.addAsset('video');
      Object.assign(world.message(), values);

      await expect(world.conversions()).resolves.toBe(0);
    });

    it('reads every email, however many there are', async () => {
      const world = createWorld();
      for (let index = 0; index < 101; index += 1) {
        const id = String(index).padStart(3, '0');
        world.addMessage({
          clickTokenHash: id,
          deliveryId: id,
          goal: index === 100 ? 'generate_content' : 'connect_account',
          id,
          providerMessageId: id,
        });
      }
      world.addClick({ messageId: '100', occurredAt: later(-2 * MINUTE) });
      world.addAsset('video');

      await world.conversions();

      expect(world.converted()).toEqual([
        ['generate_content', 'ingredient/video'],
      ]);
    });
  });
});
