import type { PrepareWarmupAccountDto } from '@api/endpoints/admin/warmup-accounts/dto/prepare-warmup-account.dto';
import {
  createPreparationWorld,
  PREPARATION_CONTEXT,
  PREPARATION_NOW,
  STARTER_CANDIDATE,
  STARTER_KEY,
} from '@api/endpoints/admin/warmup-accounts/warmup-preparation.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import type { IWarmupPreparation } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';

vi.unmock('@genfeedai/prisma');

const SITE = 'https://northstar.example/';

const minutesAgo = (minutes: number) =>
  new Date(PREPARATION_NOW.getTime() - minutes * 60_000).toISOString();

/** An account whose grant and context are done and whose starter is not. */
const UNSTARTED: IWarmupPreparation = {
  articleId: undefined,
  assetId: undefined,
  context: PREPARATION_CONTEXT,
};

const steps = ({ account }: ReturnType<typeof createPreparationWorld>) =>
  (account.diagnostics as { steps: Row[] }).steps.map(({ message, status }) => [
    status,
    message,
  ]);

describe('WarmupPreparationService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: PREPARATION_NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('who may prepare what', () => {
    it.each<
      [
        string,
        string,
        (world: ReturnType<typeof createPreparationWorld>) => void,
      ]
    >([
      ['is deleted', 'not found', ({ account }) => (account.isDeleted = true)],
      [
        'is claimed',
        'no longer in preparation',
        ({ account }) => (account.status = 'CLAIMED'),
      ],
      [
        'is archived',
        'no longer in preparation',
        ({ account }) => (account.status = 'ARCHIVED'),
      ],
      [
        'has no workspace',
        'missing warm-up workspace',
        ({ account }) => (account.brandId = null),
      ],
    ])('refuses an account that %s', async (_, message, change) => {
      const world = createPreparationWorld();
      change(world);
      const before = structuredClone(world.account);

      await expect(world.prepare({ action: 'repair' })).rejects.toThrow(
        message,
      );
      expect(world.account).toEqual(before);
    });

    it.each<[string, PrepareWarmupAccountDto]>([
      [
        'apply-context',
        {
          action: 'apply-context',
          contextDecisions: { fields: { description: { action: 'accept' } } },
        },
      ],
      ['fund', { action: 'fund', amount: 500, reason: 'Evaluation' }],
      ['repair', { action: 'repair' }],
      ['starter-content', { action: 'starter-content' }],
    ])('refuses to %s once the account changed hands', async (_, dto) => {
      for (const change of [{ status: 'CLAIMED' }, { isDeleted: true }]) {
        const world = createPreparationWorld({
          articleId: undefined,
          context: PREPARATION_CONTEXT,
        });
        world.meanwhile.push(() => Object.assign(world.account, change));
        const before = structuredClone(world.account.diagnostics);

        await expect(world.prepare(dto)).rejects.toThrow();
        expect(world.account.diagnostics).toEqual(before);
        expect(world.applied).toEqual([]);
        expect(world.queued).toEqual([]);
      }
    });

    it('refuses anyone but the recorded operator', async () => {
      const world = createPreparationWorld();

      await expect(
        world.prepare({ action: 'archive' }, 'operator-2'),
      ).rejects.toThrow('recorded preparation operator');
      expect(world.account.status).toBe('INVITED');
    });

    it('writes a failed step down and keeps what was done', async () => {
      const world = createPreparationWorld();
      Object.assign(world.account.diagnostics as Row, { source: 'referral' });
      const before = structuredClone(world.preparation());

      await expect(world.prepare({ action: 'fund' })).rejects.toThrow(
        'amount and grant reason',
      );

      const message =
        'Warm-up fund failed; completed resources were preserved. Inspect the step and retry repair.';
      expect(world.account).toMatchObject({
        auditEvents: [
          {
            actorUserId: 'operator',
            message,
            timestamp: PREPARATION_NOW.toISOString(),
          },
        ],
        diagnostics: { error: message, preparation: before },
      });

      await world.prepare({ action: 'repair' });
      expect(world.account.diagnostics).not.toHaveProperty('error');
      expect(world.account.diagnostics).toHaveProperty('source', 'referral');
      await expect(world.prepare({ action: 'fund' })).rejects.toThrow();
      expect(world.account.auditEvents).toHaveLength(3);
    });
  });

  describe('importing context', () => {
    it('stores a new draft that has to be reviewed again', async () => {
      const world = createPreparationWorld({ contextReviewedBy: 'operator' });

      await world.prepare({ action: 'preview-context', sourceUrl: SITE });

      expect(world.preparation()).toMatchObject({
        assetId: 'asset-1',
        context: {
          assetCandidates: [STARTER_CANDIDATE],
          brandId: 'brand-1',
          organizationId: 'org-1',
          url: SITE,
        },
      });
      expect(world.preparation()).not.toHaveProperty('contextReviewedAt');
      expect(world.preparation()).not.toHaveProperty('contextReviewedBy');
      expect(world.scraped).toEqual([]);
      expect(steps(world)).toEqual([
        ['done', 'Imported public brand context for review.'],
      ]);
    });

    it('uses the website of the account and needs one', async () => {
      const world = createPreparationWorld();
      await expect(
        world.prepare({ action: 'preview-context' }),
      ).rejects.toThrow('website URL is required');

      world.account.websiteUrl = SITE;
      await world.prepare({ action: 'preview-context' });
      expect(world.preparation().context).toMatchObject({ url: SITE });
    });

    it.each([
      ['linkedinUrl', 'https://www.linkedin.com/company/northstar'],
      ['xProfileUrl', 'https://x.com/northstar'],
    ])('adds a public profile found by its %s', async (field, url) => {
      const world = createPreparationWorld();

      await world.prepare({
        action: 'preview-context',
        publicProfileUrl: url,
        sourceUrl: SITE,
      });

      expect(world.scraped).toEqual([
        expect.objectContaining({ [field]: url, websiteUrl: SITE }),
      ]);
      expect(
        world.preparation().context?.fields.description?.proposedValue,
      ).toBe('From the public profile');
      expect(world.preparation().context?.evidence.at(-1)).toMatchObject({
        url,
      });
    });

    it('refuses other profiles, a deleted brand and a failed import', async () => {
      const world = createPreparationWorld();
      const preview = (publicProfileUrl?: string) =>
        world.prepare({
          action: 'preview-context',
          publicProfileUrl,
          sourceUrl: SITE,
        });

      await expect(preview('https://example.com/me')).rejects.toThrow(
        'LinkedIn or X profile',
      );
      world.world.crawled.diagnostics = [{ severity: 'warning' }];
      await preview();
      world.world.crawled.diagnostics = [{ severity: 'error' }];
      await expect(preview()).rejects.toThrow('import failed');
      world.brand.organizationId = 'org-2';
      await expect(preview('https://x.com/northstar')).rejects.toThrow(
        'Prepared brand is unavailable',
      );
      Object.assign(world.brand, { isDeleted: true, organizationId: 'org-1' });
      await expect(preview('https://x.com/northstar')).rejects.toThrow(
        'Prepared brand is unavailable',
      );
    });
  });

  describe('applying context', () => {
    const contextDecisions = {
      fields: { description: { action: 'accept' as const, value: 'About us' } },
    };
    const apply = (world: ReturnType<typeof createPreparationWorld>) =>
      world.prepare({ action: 'apply-context', contextDecisions });

    it('applies the decisions as the operator and adds up the fields', async () => {
      const world = createPreparationWorld({
        appliedContextFields: ['label'],
        context: PREPARATION_CONTEXT,
        contextReviewedAt: undefined,
      });

      await apply(world);

      expect(world.applied).toEqual([
        ['brand-1', 'org-1', contextDecisions, 'operator'],
      ]);
      expect(world.preparation()).toMatchObject({
        appliedContextFields: ['label', 'description'],
        contextReviewedAt: PREPARATION_NOW.toISOString(),
        contextReviewedBy: 'operator',
        grant: { amount: 500 },
      });
    });

    it('needs decisions and an imported draft', async () => {
      const world = createPreparationWorld({ contextReviewedAt: undefined });

      await expect(world.prepare({ action: 'apply-context' })).rejects.toThrow(
        'Select the imported context fields',
      );
      await expect(apply(world)).rejects.toThrow('Import context before');
      expect(world.applied).toEqual([]);
    });

    it.each([
      { appliedFields: [], status: 'accepted' },
      { appliedFields: ['description'], status: 'blocked' },
    ])('is not reviewed after %o', async (result) => {
      const world = createPreparationWorld({
        context: PREPARATION_CONTEXT,
        contextReviewedAt: undefined,
      });
      world.world.applyResult = result;

      await expect(apply(world)).rejects.toThrow('No accepted brand context');
      expect(world.preparation()).not.toHaveProperty('contextReviewedAt');
    });
  });

  describe('funding', () => {
    const fund = (
      world: ReturnType<typeof createPreparationWorld>,
      amount?: number,
    ) => world.prepare({ action: 'fund', amount, reason: ' Evaluation ' });

    it('grants the handoff credits once', async () => {
      const world = createPreparationWorld({ grant: undefined });
      world.grant.isDeleted = true;
      world.wallet.balance = 0;

      const view = await fund(world, 750);
      await fund(world, 750);

      const ledger = world.table('creditTransaction').slice(2);
      expect(ledger).toEqual([
        expect.objectContaining({
          amount: 750,
          description: 'Evaluation',
          idempotencyKey: 'warmup:warmup-1:grant',
          organizationId: 'org-1',
        }),
      ]);
      expect(world.wallet.balance).toBe(750);
      expect(world.preparation().grant).toEqual({
        actorUserId: 'operator',
        amount: 750,
        grantedAt: PREPARATION_NOW.toISOString(),
        reason: 'Evaluation',
        transactionId: ledger[0].id,
      });
      expect(view.readiness).toMatchObject({
        availableCredits: 750,
        ready: true,
      });
    });

    it('refuses another amount, no amount and no reason', async () => {
      const world = createPreparationWorld();

      await expect(fund(world, 1000)).rejects.toThrow('already configured');
      await expect(fund(world)).rejects.toThrow('amount and grant reason');
      await expect(
        world.prepare({ action: 'fund', amount: 500, reason: '  ' }),
      ).rejects.toThrow('amount and grant reason');
      expect(world.wallet.balance).toBe(500);
    });
  });

  describe('starting the starter content', () => {
    const start = (
      world: ReturnType<typeof createPreparationWorld>,
      values: Partial<PrepareWarmupAccountDto> = {},
    ) =>
      world.prepare({
        action: 'starter-content',
        assetCandidateId: 'banner:2',
        ...values,
      });

    it('saves the image, then queues one private article as the operator', async () => {
      const world = createPreparationWorld(UNSTARTED);

      await start(world, { prompt: 'Write about our launch' });

      const asset = world.table('asset').at(-1);
      expect(asset).toMatchObject({
        category: 'WARMUP_STARTER',
        externalId: 'warmup-1',
        origin: STARTER_CANDIDATE.url,
        parentBrandId: 'brand-1',
        parentOrgId: 'org-1',
        parentType: 'BRAND',
        userId: 'operator',
      });
      expect(asset?.cloudObjectKey).toBeTruthy();
      expect(world.queued).toEqual([
        {
          input: {
            actionType: 'generate_content',
            canonicalId: 'article.generation',
            idempotencyKey: STARTER_KEY,
            inputValues: {
              brandId: 'brand-1',
              dto: {
                category: 'linkedin-article',
                count: 1,
                generateHeaderImage: false,
                prompt: 'Write about our launch',
              },
            },
            metadata: {
              brandId: 'brand-1',
              preparedByUserId: 'operator',
              warmupAccountId: 'warmup-1',
            },
            organizationId: 'org-1',
            source: 'WarmupPreparationService',
            userId: 'operator',
          },
          options: { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
        },
      ]);
      expect(world.preparation()).toMatchObject({
        assetId: asset?.id,
        generation: {
          assetCandidateId: 'banner:2',
          key: STARTER_KEY,
          prompt: 'Write about our launch',
          startedAt: PREPARATION_NOW.toISOString(),
          status: 'running',
          workflowExecutionId: 'run-1',
        },
      });
      // The upload and the queue must not hold a database transaction open.
      expect(world.transactions.seen).toEqual([0, 0]);
    });

    it('needs no candidate when an asset is attached, and has its own prompt', async () => {
      const world = createPreparationWorld({ articleId: undefined });

      await start(world, { assetCandidateId: undefined });

      expect(world.table('asset')).toHaveLength(2);
      expect(world.queued[0].input).toMatchObject({
        inputValues: {
          dto: { prompt: expect.stringContaining('unpublished draft') },
        },
      });
    });

    it.each<[string, string, IWarmupPreparation, string | undefined]>([
      [
        'context nobody reviewed',
        'Review brand context',
        { ...UNSTARTED, contextReviewedAt: undefined },
        'banner:2',
      ],
      [
        'no grant',
        'Review brand context',
        { ...UNSTARTED, grant: undefined },
        'banner:2',
      ],
      ['no image', 'Select a reviewed', UNSTARTED, undefined],
      ['an unknown image', 'Select a reviewed', UNSTARTED, 'banner:9'],
    ])('refuses %s', async (_, message, preparation, assetCandidateId) => {
      const world = createPreparationWorld(preparation);

      await expect(start(world, { assetCandidateId })).rejects.toThrow(message);
      expect(world.queued).toEqual([]);
      expect(world.preparation()).not.toHaveProperty('generation');
    });

    it('queues one article when two requests start at once', async () => {
      const world = createPreparationWorld(UNSTARTED);

      const results = await Promise.allSettled([start(world), start(world)]);

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        expect.objectContaining({
          reason: expect.objectContaining({
            message: expect.stringContaining('already running'),
          }),
        }),
      ]);
      expect(world.queued).toHaveLength(1);
    });

    it('does not queue again while an article is running', async () => {
      const world = createPreparationWorld(UNSTARTED);
      await start(world);
      world.addRun({ status: 'RUNNING' });

      await start(world);

      expect(world.queued).toHaveLength(1);
      expect(steps(world).at(-1)).toEqual([
        'done',
        'Warm-up repair completed.',
      ]);
    });

    it('says so when another request holds the dispatch', async () => {
      const world = createPreparationWorld(UNSTARTED);
      world.held.add('warmup:starter-dispatch:warmup-1');

      await expect(start(world)).rejects.toThrow('Try again in a moment');
      expect(world.queued).toEqual([]);
      expect(world.preparation().generation?.status).toBe('running');
    });

    it('keeps the start for a repair when the image cannot be saved', async () => {
      const world = createPreparationWorld(UNSTARTED);
      Object.assign(world.imported, { contentType: 'text/html' });

      await expect(start(world, { prompt: 'Ours' })).rejects.toThrow(
        'starter import failed',
      );
      expect(world.queued).toEqual([]);
      expect(world.preparation().generation?.prompt).toBe('Ours');

      Object.assign(world.imported, { contentType: 'image/png' });
      vi.setSystemTime(PREPARATION_NOW.getTime() + 3 * 60_000);
      await world.prepare({ action: 'repair' });
      expect(world.queued).toHaveLength(1);
      expect(world.preparation().assetId).toBeTruthy();
    });
  });

  describe('repairing', () => {
    const generation = (
      values: Partial<NonNullable<IWarmupPreparation['generation']>> = {},
    ) => ({
      key: STARTER_KEY,
      startedAt: minutesAgo(3),
      status: 'running' as const,
      ...values,
    });

    it.each([
      [3, 1],
      [2, 0],
    ])(
      'queues a start lost %i minutes ago %i times',
      async (minutes, times) => {
        const world = createPreparationWorld({
          ...UNSTARTED,
          generation: generation({
            assetCandidateId: 'banner:2',
            key: 'first-key',
            prompt: 'The first prompt',
            startedAt: minutesAgo(minutes),
          }),
        });

        await world.prepare({ action: 'repair' });

        expect(world.queued).toHaveLength(times);
        for (const { input } of world.queued)
          expect(input).toMatchObject({
            idempotencyKey: 'first-key',
            inputValues: { dto: { prompt: 'The first prompt' } },
          });
        expect(world.preparation().generation).toMatchObject({
          assetCandidateId: 'banner:2',
          key: 'first-key',
          prompt: 'The first prompt',
          status: 'running',
        });
      },
    );

    it.each<[string, IWarmupPreparation]>([
      ['Review brand context', { contextReviewedAt: undefined }],
      ['Review brand context', { grant: undefined }],
      ['Select the reviewed starter asset', { assetId: undefined }],
    ])('asks to "%s" before it queues a lost start', async (message, lost) => {
      const world = createPreparationWorld({
        generation: generation(),
        ...lost,
      });

      await expect(world.prepare({ action: 'repair' })).rejects.toThrow(
        message,
      );
      expect(world.queued).toEqual([]);
    });

    it('uses an image saved before the interruption', async () => {
      const world = createPreparationWorld({
        ...UNSTARTED,
        generation: generation({ assetCandidateId: 'banner:2' }),
      });
      const saved = { ...world.asset };
      Object.assign(world.asset, {
        category: 'WARMUP_STARTER',
        externalId: 'warmup-1',
        origin: STARTER_CANDIDATE.url,
      });

      await world.prepare({ action: 'repair' });

      expect(world.preparation().assetId).toBe(saved.id);
      expect(world.table('asset')).toHaveLength(2);
    });

    it('leaves a dispatch in flight and a finished starter alone', async () => {
      const world = createPreparationWorld({ generation: generation() });
      world.held.add('warmup:starter-dispatch:warmup-1');
      await world.prepare({ action: 'repair' });

      world.held.clear();
      Object.assign(world.preparation(), {
        generation: generation({ status: 'completed' }),
      });
      await world.prepare({ action: 'repair' });

      expect(world.queued).toEqual([]);
    });

    it('takes over the article of a finished run', async () => {
      const world = createPreparationWorld({
        articleId: undefined,
        generation: generation({ error: 'old' }),
      });
      Object.assign(world.article, { category: 'post', scope: 'USER' });
      world.addRun({ status: 'COMPLETED' }, [
        { nodeId: 'other', output: { articles: [{ id: 'article-2' }] } },
        {
          nodeId: 'invalidate-cache',
          output: { articles: [{ id: 'article-1' }] },
        },
      ]);

      const view = await world.prepare({ action: 'repair' });

      expect(world.article).toMatchObject({
        category: 'linkedin-article',
        scope: 'ORGANIZATION',
      });
      expect(world.preparation()).toMatchObject({
        articleId: 'article-1',
        generation: {
          key: STARTER_KEY,
          status: 'completed',
          workflowExecutionId: 'run-1',
        },
      });
      expect(world.preparation().generation).not.toHaveProperty('error');
      expect(view.readiness?.ready).toBe(true);
    });

    it.each<[string, unknown]>([
      ['no output', undefined],
      ['a list', [{ id: 'article-1' }]],
      ['no articles', { articles: [] }],
      ['an article without an id', { articles: [{ id: 1 }] }],
    ])('refuses a finished run with %s', async (_, output) => {
      const world = createPreparationWorld({ generation: generation() });
      world.addRun({ status: 'COMPLETED' }, [
        { nodeId: 'invalidate-cache', output },
      ]);

      await expect(world.prepare({ action: 'repair' })).rejects.toThrow(
        'no article output',
      );
    });

    it.each([
      { brandId: 'brand-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
      { publishedAt: PREPARATION_NOW },
      { status: 'PUBLISHED' },
      { userId: 'customer-1' },
    ])('refuses the article of a run once it has %o', async (values) => {
      const world = createPreparationWorld({ generation: generation() });
      Object.assign(world.article, { scope: 'USER' }, values);
      world.addRun({ status: 'COMPLETED' }, [
        {
          nodeId: 'invalidate-cache',
          output: { articles: [{ id: 'article-1' }] },
        },
      ]);

      await expect(world.prepare({ action: 'repair' })).rejects.toThrow(
        'no longer a private draft',
      );
      expect(world.article.scope).toBe('USER');
    });

    it.each<[string, Row, string]>([
      ['its own error', { error: 'Out of credits' }, 'Out of credits'],
      ['the error of the failed step', {}, 'Model refused'],
      [
        'its status',
        { failedNodeId: null, status: 'CANCELLED' },
        'Starter article workflow cancelled',
      ],
    ])('explains a failed run with %s', async (_, values, reason) => {
      const world = createPreparationWorld({ generation: generation() });
      world.addRun({ failedNodeId: 'write', status: 'FAILED', ...values }, [
        { error: 'Unrelated', nodeId: 'read' },
        { error: 'Model refused', nodeId: 'write' },
      ]);

      await world.prepare({ action: 'repair' });

      expect(world.preparation()).toMatchObject({
        articleId: 'article-1',
        generation: {
          error: reason,
          key: STARTER_KEY,
          status: 'failed',
          workflowExecutionId: 'run-1',
        },
      });
      expect(steps(world)).toEqual([
        ['failed', `Starter article generation failed: ${reason}`],
        ['done', 'Warm-up repair completed.'],
      ]);
      expect(world.queued).toEqual([]);

      await world.prepare({ action: 'repair' });
      expect(steps(world).map(([status]) => status)).toEqual([
        'failed',
        'done',
        'done',
      ]);
    });

    it('resumes a run at its failed step, and only its own', async () => {
      const world = createPreparationWorld({ generation: generation() });
      const run = world.addRun({ failedNodeId: 'write', status: 'FAILED' });
      const resumed = [
        [
          'run-1',
          {
            data: {},
            organizationId: 'org-1',
            platform: 'manual',
            type: 'resume',
            userId: 'operator',
          },
        ],
      ];

      await world.prepare({ action: 'repair' });
      expect(world.resumed).toEqual(resumed);

      run.failedNodeId = null;
      await world.prepare({ action: 'repair' });
      run.failedNodeId = 'write';
      run.status = 'RUNNING';
      await world.prepare({ action: 'repair' });
      expect(world.resumed).toEqual(resumed);
    });

    it('does not resume the run of someone else', async () => {
      const world = createPreparationWorld({
        generation: generation({ startedAt: minutesAgo(1) }),
      });
      world.addRun({
        failedNodeId: 'write',
        status: 'FAILED',
        userId: 'customer-1',
      });

      await world.prepare({ action: 'repair' });

      expect(world.resumed).toEqual([]);
    });

    it.each([
      { idempotencyKey: 'other' },
      { isDeleted: true },
      { organizationId: 'org-2' },
    ])('does not mistake a run with %o for the starter', async (values) => {
      const world = createPreparationWorld({
        generation: generation({ startedAt: minutesAgo(1) }),
      });
      world.addRun({ failedNodeId: 'write', status: 'FAILED', ...values });

      await world.prepare({ action: 'repair' });

      expect(world.resumed).toEqual([]);
      expect(world.preparation().generation?.status).toBe('running');
    });

    it('restores the promised credits, each time by what was spent', async () => {
      const world = createPreparationWorld({ preparationCredits: 10 });
      world.wallet.balance = 460;
      await world.prepare({ action: 'repair' });
      await world.prepare({ action: 'repair' });
      world.wallet.balance = 495;
      await world.prepare({ action: 'repair' });

      expect(world.wallet.balance).toBe(500);
      expect(world.preparation().preparationCredits).toBe(55);
      expect(
        world
          .table('creditTransaction')
          .slice(2)
          .map(({ amount, idempotencyKey }) => [amount, idempotencyKey]),
      ).toEqual([
        [40, 'warmup:warmup-1:preparation:1'],
        [5, 'warmup:warmup-1:preparation:2'],
      ]);
    });

    it.each<[string, IWarmupPreparation, Row]>([
      ['credits are held', {}, { heldAmount: 5 }],
      ['nothing was promised', { grant: undefined }, {}],
      [
        'the starter is running',
        { generation: generation({ startedAt: minutesAgo(1) }) },
        {},
      ],
    ])('adds no credits while %s', async (_, preparation, wallet) => {
      const world = createPreparationWorld(preparation);
      Object.assign(world.wallet, { balance: 460, ...wallet });

      await world.prepare({ action: 'repair' });

      expect(world.wallet.balance).toBe(460);
    });
  });

  describe('attaching starters', () => {
    const attach = (
      world: ReturnType<typeof createPreparationWorld>,
      values: Partial<PrepareWarmupAccountDto> = {},
    ) =>
      world.prepare({
        action: 'attach-starters',
        articleId: 'article-1',
        assetId: 'asset-1',
        ...values,
      });

    it('shares the draft with the organization', async () => {
      const world = createPreparationWorld({
        articleId: undefined,
        assetId: undefined,
      });
      world.article.scope = 'USER';
      world.customerMember.isActive = true;

      const view = await attach(world);

      // Every step puts the workspace itself right as well.
      expect(world.customerMember.isActive).toBe(false);

      expect(world.article.scope).toBe('ORGANIZATION');
      expect(world.preparation()).toMatchObject({
        articleId: 'article-1',
        assetId: 'asset-1',
      });
      expect(view.readiness?.ready).toBe(true);
    });

    it('needs both', async () => {
      const world = createPreparationWorld();

      for (const missing of [{ articleId: undefined }, { assetId: undefined }])
        await expect(attach(world, missing)).rejects.toThrow('Select both');
    });

    it.each<['article' | 'asset', Row]>([
      ['asset', { cloudObjectKey: null }],
      ['asset', { isDeleted: true }],
      ['asset', { parentBrandId: 'brand-2' }],
      ['asset', { parentOrgId: 'org-2' }],
      ['asset', { userId: 'customer-1' }],
      ['article', { brandId: 'brand-2' }],
      ['article', { category: 'post' }],
      ['article', { isDeleted: true }],
      ['article', { organizationId: 'org-2' }],
      ['article', { publishedAt: PREPARATION_NOW }],
      ['article', { status: 'PUBLISHED' }],
      ['article', { userId: 'customer-1' }],
    ])('refuses an %s with %o', async (kind, values) => {
      const world = createPreparationWorld({
        articleId: undefined,
        assetId: undefined,
      });
      world.article.scope = 'USER';
      Object.assign(world[kind], values);

      await expect(attach(world)).rejects.toThrow('must belong');
      expect(world.article.scope).toBe('USER');
      expect(world.preparation()).not.toHaveProperty('articleId');
    });
  });

  describe('archiving', () => {
    const addInvitation = (
      world: ReturnType<typeof createPreparationWorld>,
      id: string,
      values: Row = {},
    ) => {
      const row: Row = {
        acceptedAt: null,
        id,
        isDeleted: false,
        organizationId: 'org-1',
        status: 'delivered',
        ...values,
      };
      world.table('invitation').push(row);
      return row;
    };

    it('withdraws the invitation and the access of the operator', async () => {
      const world = createPreparationWorld();
      const own = addInvitation(world, 'invite-1');
      const colleague = addInvitation(world, 'invite-9');
      const member: Row = { ...world.operatorMember, userId: 'colleague' };
      world.table('member').push(member);

      await world.prepare({ action: 'archive' });

      expect(world.account.status).toBe('ARCHIVED');
      expect(own).toMatchObject({
        revokedAt: PREPARATION_NOW,
        status: 'revoked',
      });
      expect(colleague.status).toBe('delivered');
      expect(world.operatorMember.isActive).toBe(false);
      expect(member.isActive).toBe(true);
      expect(world.other.operatorMember.isActive).toBe(true);
      expect(world.other.account.status).toBe('INVITED');
    });

    it.each([
      { acceptedAt: PREPARATION_NOW },
      { isDeleted: true },
      { organizationId: 'org-2' },
    ])('leaves an invitation with %o as it is', async (values) => {
      const world = createPreparationWorld();
      const invitation = addInvitation(world, 'invite-1', values);

      await world.prepare({ action: 'archive' });

      expect(invitation.status).toBe('delivered');
    });

    it('waits for a starter that can still write', async () => {
      const world = createPreparationWorld({
        generation: {
          key: STARTER_KEY,
          startedAt: minutesAgo(1),
          status: 'running',
        },
      });
      const invitation = addInvitation(world, 'invite-1');

      await expect(world.prepare({ action: 'archive' })).rejects.toThrow(
        'Wait for generation',
      );
      expect(invitation.status).toBe('delivered');
      expect(world.operatorMember.isActive).toBe(true);
    });
  });
});
