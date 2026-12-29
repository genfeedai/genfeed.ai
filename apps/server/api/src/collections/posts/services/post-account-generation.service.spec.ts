import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';

vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostAccountGenerationService } from '@api/collections/posts/services/post-account-generation.service';
import type { AccountGenerationFunding } from '@api/collections/posts/services/post-account-generation.types';
import type { AccountGenerationJobData } from '@api/collections/posts/services/post-account-generation-job.types';
import { PostAccountGenerationRunnerService } from '@api/collections/posts/services/post-account-generation-runner.service';
import type { BrandedTextGenerationRequestV1 } from '@api/services/branded-text-generation/branded-text-generation.types';
import {
  CredentialPlatform,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { BrandedGenerationReceiptV1 } from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import { Prisma } from '@genfeedai/prisma';
import { HttpException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const organizationId = 'org-1';
const brandId = 'brand-1';
const userId = 'user-1';
const credentialId = 'cred-1';
const identity = { brandId, id: userId, organizationId, userId };

const context = {
  account: {
    handle: 'acct',
    id: credentialId,
    label: 'Acct',
    platform: CredentialPlatform.TWITTER,
  },
  brand: { id: brandId, label: 'Brand' },
  constraints: {
    maxWeightedCharacters: 280,
    notes: [],
    supportsThreads: true,
    usesWeightedCharacters: true,
  },
  promptHints: ['Account: Acct'],
};

type Doc = Record<string, unknown> & { id: string };

function receipt(
  id: string,
  overrides: Partial<{
    attempt: string | null;
    compliance: string;
    state: string;
  }> = {},
): BrandedGenerationReceiptV1 {
  return {
    compliance: overrides.compliance ?? 'unverified',
    execution:
      overrides.attempt === null
        ? null
        : { providerAttemptRef: overrides.attempt ?? `openrouter:${id}` },
    id,
    revision: 4,
    state: overrides.state ?? 'needs_review',
  } as unknown as BrandedGenerationReceiptV1;
}

describe('PostAccountGenerationService', () => {
  let store: Map<string, Doc>;
  let nextId: number;
  const accountContext = { resolve: vi.fn() };
  const activityRecorder = { record: vi.fn(), update: vi.fn() };
  const textTaskModel = testTextTaskModel();
  const billing = {
    quote: vi.fn(),
    assertBatchSize: vi.fn(),
    queuedApiKey: vi.fn(),
    bindDispatch: vi.fn(),
    releaseDispatch: vi.fn(),
    releaseRun: vi.fn(),
    reserveRun: vi.fn(),
    settleDispatch: vi.fn(),
  };
  const modeResolver = { resolve: vi.fn() };
  const seam = { generate: vi.fn(), generateThread: vi.fn() };
  const learning = {
    bindArtifact: vi.fn(),
    resolve: vi.fn(),
    revalidate: vi.fn(),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const postsService = {
    prisma: { post: { findFirst: vi.fn() } },
    create: vi.fn(),
    find: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    finishGenerationPlaceholder: vi.fn(),
    patch: vi.fn(),
    patchOneWhere: vi.fn(),
  };
  const lineage = { recordPostRemixLineage: vi.fn() };
  const websocket = { emit: vi.fn() };
  let service: PostAccountGenerationService;
  let runner: PostAccountGenerationRunnerService;
  const queue = {
    claim: vi.fn(),
    renew: vi.fn(),
    enqueue: vi.fn(),
    release: vi.fn(),
  };

  const funding = (
    overrides: Partial<AccountGenerationFunding> = {},
  ): AccountGenerationFunding => ({
    apiKey: undefined,
    creditsPerDispatch: 2,
    poolReservationId: 'pool-1',
    ...overrides,
  });

  /** Seam double: runs the hooks the real seam runs, then answers with `outcome`. */
  function seamAnswers(
    answer: (
      request: BrandedTextGenerationRequestV1,
      call: number,
    ) => Promise<'ok' | { stop: string; attempt?: string | null } | 'throw'>,
  ) {
    let call = 0;
    return async (request: BrandedTextGenerationRequestV1) => {
      const index = call++;
      await request.admitDispatch?.();
      const result = await answer(request, index);
      const id = `receipt-${request.input.requestKey}-${request.input.candidateIndex}`;
      if (result === 'throw')
        throw new HttpException('skill_context_unavailable', 503);
      if (result !== 'ok')
        return {
          hasNewDispatch: result.attempt !== null,
          kind: 'stopped' as const,
          postId: null,
          reasonCode: result.stop,
          receipt: receipt(id, {
            attempt:
              result.attempt === undefined
                ? `openrouter:${id}`
                : result.attempt,
            state: 'blocked',
          }),
        };
      const text =
        request.input.format === 'thread'
          ? 'Post one\n\nPost two\n\nPost three'
          : `Generated ${index}`;
      expect(request.acceptText(text)).toBe(true);
      const { postId } = await request.persistText(text);
      return {
        hasNewDispatch: true,
        kind: 'completed' as const,
        postId,
        receipt: receipt(id),
        text,
      };
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    billing.assertBatchSize.mockReset();
    for (const method of Object.values(queue))
      method.mockReset().mockResolvedValue(undefined);
    billing.queuedApiKey
      .mockReset()
      .mockImplementation(
        async (_model: string, _scope: unknown, isByok: boolean) =>
          isByok ? 'byok-key' : undefined,
      );
    seam.generate.mockReset();
    seam.generateThread.mockReset();
    store = new Map();
    nextId = 0;
    accountContext.resolve.mockResolvedValue(context);
    activityRecorder.record.mockResolvedValue({ id: 'activity-1' });
    activityRecorder.update.mockResolvedValue(undefined);
    textTaskModel.resolve.mockResolvedValue('openai/gpt-5-mini');
    modeResolver.resolve.mockResolvedValue({ mode: 'approved_brand' });
    billing.reserveRun.mockResolvedValue(funding());
    billing.bindDispatch.mockImplementation(
      async (_funding: unknown, _scope: unknown, key: string) => `hold:${key}`,
    );
    billing.settleDispatch.mockResolvedValue(undefined);
    billing.releaseDispatch.mockResolvedValue(undefined);
    billing.releaseRun.mockResolvedValue(undefined);
    learning.resolve.mockImplementation(
      async (_dto: unknown, posts: Doc[]) => ({
        contributions: posts.map(() => ({})),
        decisionIds: posts.map(() => undefined),
        input: null,
        organizationId,
        receipts: posts.map(() => ({ mode: 'unavailable' })),
      }),
    );
    learning.bindArtifact.mockResolvedValue(undefined);
    learning.revalidate.mockResolvedValue(undefined);
    lineage.recordPostRemixLineage.mockResolvedValue(undefined);
    websocket.emit.mockResolvedValue(undefined);
    postsService.create.mockImplementation(
      async (data: Record<string, unknown>) => {
        const doc = { ...data, id: `post-${++nextId}` } as Doc;
        store.set(doc.id, doc);
        return doc;
      },
    );
    postsService.patch.mockImplementation(
      async (id: string, data: Record<string, unknown>) => {
        const doc = { ...store.get(id), ...data, id } as Doc;
        store.set(id, doc);
        return doc;
      },
    );
    postsService.finishGenerationPlaceholder.mockImplementation(
      async (
        id: string,
        _organizationId: string,
        data: Record<string, unknown>,
      ) => postsService.patch(id, data),
    );
    postsService.findOne.mockImplementation(
      async (where: { id: string }) => store.get(where.id) ?? null,
    );
    postsService.find.mockImplementation(
      async (where: { groupId?: string; parentId?: string }) =>
        [...store.values()].filter((doc) =>
          where.parentId
            ? doc.parentId === where.parentId
            : doc.groupId === where.groupId,
        ),
    );
    postsService.findAll.mockImplementation(
      async (
        where: { groupId: string; id: { not: string } },
        options: { limit: number },
      ) => ({
        docs: [...store.values()]
          .filter(
            (doc) =>
              doc.groupId === where.groupId &&
              doc.id !== where.id.not &&
              doc.targetExecutionState === TargetExecutionState.DRAFT,
          )
          .slice(0, options.limit),
      }),
    );
    postsService.patchOneWhere.mockImplementation(
      async (
        where: { id: string; targetExecutionState: string },
        data: Record<string, unknown>,
      ) => {
        const doc = store.get(where.id);
        if (!doc || doc.targetExecutionState !== where.targetExecutionState)
          return null;
        const next = { ...doc, ...data } as Doc;
        store.set(where.id, next);
        return next;
      },
    );
    service = new PostAccountGenerationService(
      accountContext as never,
      activityRecorder as never,
      textTaskModel,
      billing as never,
      modeResolver as never,
      seam as never,
      learning as never,
      logger as never,
      postsService as never,
      lineage as never,
      websocket as never,
      queue as never,
    );
    runner = new PostAccountGenerationRunnerService(
      service,
      queue as never,
      billing as never,
      accountContext as never,
      postsService as never,
      logger as never,
      websocket as never,
    );
  });

  interface RunInput {
    count: number;
    credentialId: string;
    format: 'post' | 'thread';
    topic: string;
  }
  const dto: RunInput = {
    count: 3,
    credentialId,
    format: 'post',
    topic: 'AI technology',
  };

  async function run(
    overrides: Partial<RunInput> = {},
  ): Promise<{ posts: PostDocument[] }> {
    const input = { ...dto, ...overrides };
    const posts = await service.start(input, identity);
    await runner.process(
      queue.enqueue.mock.calls.at(-1)?.[0] as AccountGenerationJobData,
    );
    return { posts };
  }

  describe('recovering a missed post', () => {
    const source = {
      id: 'old',
      updatedAt: new Date(5000),
      category: 'VIDEO',
      credentialId,
      description: 'A weekly recap',
      platform: 'twitter',
      scheduledDate: new Date(1),
      targetExecutionState: TargetExecutionState.PAUSED,
      targetError: { code: 'media_conversion_failed' },
      ingredientLinks: [
        {
          ingredient: {
            id: 'copy',
            generationSource: 'channel-video-conversion',
            parentId: 'original',
          },
        },
      ],
    };
    beforeEach(() => {
      postsService.prisma.post.findFirst.mockImplementation(
        async ({ where }) => {
          if (where.id) return source;
          const key = where.targetIdempotencyKey;
          return (
            [...store.values()]
              .reverse()
              .find((doc) =>
                where.isDeleted === true
                  ? doc.isDeleted &&
                    String(doc.targetIdempotencyKey).startsWith(key.startsWith)
                  : doc.targetIdempotencyKey === key,
              ) ?? null
          );
        },
      );
      billing.quote.mockResolvedValue(2);
    });

    it('only a new quote after deletion can buy a replacement draft', async () => {
      const first = await service.quoteRecovery('old', identity);
      const old = await service.recoverDraft('old', first, identity);
      await postsService.patch(old.id, { isDeleted: true });
      const replacement = await service.quoteRecovery('old', identity);
      expect(replacement.version).not.toEqual(first.version);
      await expect(
        service.recoverDraft('old', first, identity),
      ).rejects.toThrow();
      const next = await service.recoverDraft('old', replacement, identity);
      const replay = await service.recoverDraft('old', replacement, identity);
      expect(next.id).not.toBe(old.id);
      expect(replay.id).toBe(next.id);
      expect(
        [...store.values()].filter((d) => !d.isDeleted).map((d) => d.id),
      ).toEqual([next.id]);
      expect(billing.reserveRun).toHaveBeenCalledTimes(2);
      expect(queue.enqueue).toHaveBeenCalledTimes(2);
    });

    it('rejects a scheduled post during pickup and after a recent retry before quoting or charging', async () => {
      const now = Date.now();
      const scheduled = {
        ...source,
        targetExecutionState: TargetExecutionState.SCHEDULED,
        targetError: null,
      };
      for (const timing of [
        { scheduledDate: new Date(now - 1) },
        {
          scheduledDate: new Date(now - 7200000),
          lastAttemptAt: new Date(now - 1000),
        },
        {
          scheduledDate: new Date(now - 7200000),
          nextScheduledDate: new Date(now - 1000),
        },
      ]) {
        postsService.prisma.post.findFirst.mockResolvedValueOnce({
          ...scheduled,
          ...timing,
        });
        await expect(service.quoteRecovery('old', identity)).rejects.toThrow(
          'no longer needs',
        );
      }
      expect(billing.quote).not.toHaveBeenCalled();
      expect(store.size).toBe(0);
    });

    it('quotes without generating, then makes one same-channel draft with the original video and no schedule', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      expect(await service.quoteRecovery('old', identity)).toEqual({
        credits: 2,
        version: source.updatedAt.toISOString(),
      });
      expect(store.size).toBe(0);
      expect(billing.reserveRun).not.toHaveBeenCalled();
      const draft = await service.recoverDraft(
        'old',
        { credits: 2, version: source.updatedAt.toISOString() },
        identity,
      );
      const job = queue.enqueue.mock.calls[0][0] as AccountGenerationJobData;
      expect(job.dto).toMatchObject({
        count: 1,
        credentialId,
        topic: 'A weekly recap',
        format: 'post',
      });
      await runner.process(job);
      expect([...store.values()]).toEqual([
        expect.objectContaining({
          id: draft.id,
          brandId,
          credentialId,
          category: 'VIDEO',
          platform: 'twitter',
          ingredients: ['original'],
          originalPostId: 'old',
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      ]);
      const replay = await service.recoverDraft(
        'old',
        { credits: 2, version: source.updatedAt.toISOString() },
        identity,
      );
      expect(replay.id).toBe(draft.id);
      expect(store.size).toBe(1);
      expect(billing.reserveRun).toHaveBeenCalledOnce();
      expect(queue.enqueue).toHaveBeenCalledOnce();
      expect(store.get(draft.id)?.scheduledDate).toBeUndefined();
      expect(postsService.prisma.post.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            brandId,
            organizationId,
            id: 'old',
            isDeleted: false,
          }),
        }),
      );
    });
    it('refuses a stale quote and an actor without access to the brand before reserving credits', async () => {
      postsService.prisma.post.findFirst.mockResolvedValue(source);
      const outsider = { ...identity, allowedBrandIds: ['other-brand'] };
      await expect(service.quoteRecovery('old', outsider)).rejects.toThrow(
        'not found',
      );
      await expect(
        service.recoverDraft(
          'old',
          { credits: 2, version: source.updatedAt.toISOString() },
          outsider,
        ),
      ).rejects.toThrow('not found');
      await expect(
        service.recoverDraft(
          'old',
          { credits: 2, version: new Date(1).toISOString() },
          identity,
        ),
      ).rejects.toThrow('changed');
      expect(store.size).toBe(0);
      expect(billing.reserveRun).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('does not start a run for a deliberate pause or a source outside the brand', async () => {
      postsService.prisma.post.findFirst
        .mockResolvedValueOnce({ ...source, targetError: null })
        .mockResolvedValueOnce(null);
      await expect(
        service.recoverDraft(
          'old',
          { credits: 2, version: source.updatedAt.toISOString() },
          identity,
        ),
      ).rejects.toThrow('no longer needs');
      await expect(
        service.recoverDraft(
          'old',
          { credits: 2, version: source.updatedAt.toISOString() },
          identity,
        ),
      ).rejects.toThrow('not found');
      expect(store.size).toBe(0);
      expect(billing.reserveRun).not.toHaveBeenCalled();
    });
  });
  describe('start', () => {
    it('creates only a bounded initial page for a large account run', async () => {
      const posts = await service.start({ ...dto, count: 13 }, identity);
      expect(posts).toHaveLength(10);
      expect(postsService.create).toHaveBeenCalledTimes(10);
    });
    it('does not generate or save provider keys during the HTTP request', async () => {
      billing.reserveRun.mockResolvedValue(
        funding({
          apiKey: 'byok-key',
          poolReservationId: null,
          creditsPerDispatch: 0,
        }),
      );
      await service.start(dto, {
        ...identity,
        apiKeyId: 'credential-secret',
        emailAddresses: [{ emailAddress: 'private@example.com' }],
      } as never);
      expect(seam.generate).not.toHaveBeenCalled();
      const data = queue.enqueue.mock.calls[0][0] as AccountGenerationJobData;
      expect(data.run.isByok).toBe(true);
      expect(JSON.stringify(data)).not.toContain('byok-key');
      expect(data.run.identity.apiKeyId).toBe('credential-secret');
      expect(JSON.stringify(data)).not.toContain('private@example.com');
    });

    it('rejects overlapping runs before holding credits or creating posts', async () => {
      queue.claim.mockRejectedValueOnce(
        new HttpException('already active', 429),
      );
      await expect(service.start(dto, identity)).rejects.toMatchObject({
        status: 429,
      });
      expect(billing.reserveRun).not.toHaveBeenCalled();
      expect(postsService.create).not.toHaveBeenCalled();
    });

    it('processes a large run as bounded pages with unique receipts and one credit pool', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      const posts = await service.start({ ...dto, count: 13 }, identity);
      const first = queue.enqueue.mock.calls[0][0] as AccountGenerationJobData;
      await runner.process(first);
      expect(billing.releaseRun).not.toHaveBeenCalled();
      expect(queue.enqueue).toHaveBeenCalledTimes(2);
      const second = queue.enqueue.mock.calls[1][0] as AccountGenerationJobData;
      expect(second.offset).toBe(10);
      expect(second.postIds).toHaveLength(3);
      expect(second.previousTexts).toHaveLength(10);
      await runner.process(second);
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
      expect(billing.reserveRun).toHaveBeenCalledTimes(1);
      expect(
        [...store.values()].every(
          (post) => post.targetExecutionState === TargetExecutionState.DRAFT,
        ),
      ).toBe(true);
      expect(
        seam.generate.mock.calls.map(
          ([request]) => request.input.candidateIndex,
        ),
      ).toEqual(Array.from({ length: 13 }, (_, i) => i));
      expect(
        new Set([...store.values()].map((post) => post.brandedReceiptId)).size,
      ).toBe(13);
      expect(posts).toHaveLength(10);
      expect(websocket.emit).toHaveBeenCalledWith(
        '/brands/brand-1',
        expect.objectContaining({ event: 'account-generation-progress' }),
        { brandId, organizationId, startedBy: userId },
      );
    });

    it('rejects an oversized legacy fee-free job before resolving keys or dispatching', async () => {
      await service.start(dto, identity);
      const data = queue.enqueue.mock.calls[0][0] as AccountGenerationJobData;
      data.dto = { ...data.dto, count: 51 };
      data.run.funding = { creditsPerDispatch: 0, poolReservationId: null };
      data.run.isByok = true;
      billing.assertBatchSize.mockImplementationOnce(() => {
        throw new HttpException('account_generation_batch_limit', 400);
      });
      await expect(runner.process(data)).rejects.toMatchObject({ status: 400 });
      expect(billing.assertBatchSize).toHaveBeenCalledWith(51, 0);
      expect(billing.queuedApiKey).not.toHaveBeenCalled();
      expect(seam.generate).not.toHaveBeenCalled();
      expect(
        [...store.values()].every(
          (post) => post.targetExecutionState === TargetExecutionState.FAILED,
        ),
      ).toBe(true);
      expect(queue.release).toHaveBeenCalled();
    });

    it('stops a queued BYOK run when its key becomes unavailable', async () => {
      billing.reserveRun.mockResolvedValue(
        funding({
          apiKey: 'byok-key',
          poolReservationId: null,
          creditsPerDispatch: 0,
        }),
      );
      const posts = await service.start(dto, identity);
      billing.queuedApiKey.mockRejectedValueOnce(
        new Error('subscription unavailable'),
      );
      await expect(
        runner.process(
          queue.enqueue.mock.calls[0][0] as AccountGenerationJobData,
        ),
      ).rejects.toThrow('subscription unavailable');
      expect(seam.generate).not.toHaveBeenCalled();
      for (const post of posts)
        expect(store.get(String(post.id))?.targetExecutionState).toBe(
          TargetExecutionState.FAILED,
        );
      expect(queue.release).toHaveBeenCalled();
    });

    it('releases the lease and funding even when failure state persistence fails', async () => {
      await service.start(dto, identity);
      postsService.patchOneWhere.mockRejectedValueOnce(
        new Error('DB unavailable'),
      );
      await runner.fail(
        queue.enqueue.mock.calls[0][0] as AccountGenerationJobData,
      );
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
      expect(queue.release).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalled();
    });

    it('cleans up initial placeholders and the credit pool when enqueueing fails', async () => {
      queue.enqueue.mockRejectedValueOnce(new Error('Redis unavailable'));
      await expect(service.start(dto, identity)).rejects.toThrow(
        'Redis unavailable',
      );
      expect(
        [...store.values()].every(
          (post) => post.targetExecutionState === TargetExecutionState.FAILED,
        ),
      ).toBe(true);
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
      expect(queue.release).toHaveBeenCalledTimes(1);
      expect(seam.generate).not.toHaveBeenCalled();
    });

    it('keeps completed posts when the next page cannot be enqueued', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      await service.start({ ...dto, count: 13 }, identity);
      queue.enqueue.mockRejectedValueOnce(new Error('Redis unavailable'));
      await expect(
        runner.process(
          queue.enqueue.mock.calls[0][0] as AccountGenerationJobData,
        ),
      ).rejects.toThrow('Redis unavailable');
      expect(
        [...store.values()]
          .slice(0, 10)
          .every(
            (post) => post.targetExecutionState === TargetExecutionState.DRAFT,
          ),
      ).toBe(true);
      expect(
        [...store.values()]
          .slice(10)
          .every(
            (post) => post.targetExecutionState === TargetExecutionState.FAILED,
          ),
      ).toBe(true);
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
    });

    it('refuses with the funding error before any placeholder or dispatch exists', async () => {
      billing.reserveRun.mockRejectedValueOnce(
        new HttpException('Insufficient credits', HttpStatus.PAYMENT_REQUIRED),
      );

      await expect(service.start(dto, identity)).rejects.toMatchObject({
        status: HttpStatus.PAYMENT_REQUIRED,
      });
      expect(postsService.create).not.toHaveBeenCalled();
      expect(seam.generate).not.toHaveBeenCalled();
    });

    it('bills and runs the model saved for the account platform', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      textTaskModel.resolve.mockImplementation(
        async (_task, params) =>
          `openai/${params.organizationId}-${params.brandId}-${params.platform}`,
      );

      await run();

      const model = `openai/${organizationId}-${brandId}-twitter`;
      expect(billing.reserveRun).toHaveBeenCalledWith(
        expect.objectContaining({ model }),
      );
      expect(
        seam.generate.mock.calls.map(([request]) => request.input.model),
      ).toEqual([model, model, model]);
    });

    it('takes ONE hold covering every dispatch of the run', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await run();

      expect(billing.reserveRun).toHaveBeenCalledTimes(1);
      expect(billing.reserveRun).toHaveBeenCalledWith(
        expect.objectContaining({
          dispatchCount: 3,
          model: 'openai/gpt-5-mini',
        }),
      );
    });

    it('reserves a single dispatch for a thread, whatever its length', async () => {
      seam.generateThread.mockImplementation(seamAnswers(async () => 'ok'));

      await run({ count: 3, format: 'thread' });

      expect(billing.reserveRun).toHaveBeenCalledWith(
        expect.objectContaining({ dispatchCount: 1 }),
      );
    });

    it('refuses a model that cannot dispatch through the seam, with nothing held', async () => {
      textTaskModel.resolve.mockResolvedValueOnce('replicate/some-model');

      await expect(service.start(dto, identity)).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(billing.reserveRun).not.toHaveBeenCalled();
    });

    it('returns the hold when the placeholders cannot be created', async () => {
      postsService.create.mockRejectedValueOnce(new Error('DB error'));

      await expect(service.start(dto, identity)).rejects.toThrow('DB error');
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
      expect(seam.generate).not.toHaveBeenCalled();
    });

    it('creates tagged placeholders sharing the run id as their group', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      const { posts } = await run();

      expect(posts).toHaveLength(3);
      const groups = new Set(
        postsService.create.mock.calls.map(([data]) => data.groupId),
      );
      expect(groups.size).toBe(1);
      expect(postsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Generating...',
          platform: CredentialPlatform.TWITTER,
          promptUsed: expect.stringContaining('post 1 of 3'),
          source: 'account-generation',
          targetExecutionState: TargetExecutionState.PUBLISHING,
        }),
        undefined,
        { isGenerationPlaceholder: true },
      );
    });
  });

  describe('post runs', () => {
    it('makes one branded dispatch per post under one batch id, in order', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      const { posts } = await run();

      const requests = seam.generate.mock.calls.map(
        ([request]) => request as BrandedTextGenerationRequestV1,
      );
      expect(requests).toHaveLength(3);
      expect(requests.map((request) => request.input.candidateIndex)).toEqual([
        0, 1, 2,
      ]);
      const groupId = String(posts[0].groupId);
      for (const request of requests) {
        expect(request.input).toMatchObject({
          brandId,
          contentType: 'post',
          format: 'text',
          mode: 'approved_brand',
          requestKey: groupId,
          runId: groupId,
          surface: 'api',
        });
        expect(request.input.parentRequestId).toBeUndefined();
      }
      expect(seam.generateThread).not.toHaveBeenCalled();
    });

    it('revalidates the learning session before every dispatch after the first', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await run();

      expect(learning.revalidate).toHaveBeenCalledTimes(2);
    });

    it('hands each dispatch the contribution its own receipt applied', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      const contribution = { styleDirectives: ['Open with a question.'] };
      learning.resolve.mockImplementation(
        async (_dto: unknown, posts: Doc[]) => ({
          contributions: posts.map((_post, index) =>
            index === 1 ? contribution : {},
          ),
          decisionIds: posts.map(() => undefined),
          input: null,
          organizationId,
          receipts: posts.map(() => ({ mode: 'unavailable' })),
        }),
      );

      await run();

      const requests = seam.generate.mock.calls.map(
        ([request]) => request as BrandedTextGenerationRequestV1,
      );
      expect(requests.map((request) => request.learningContribution)).toEqual([
        {},
        contribution,
        {},
      ]);
    });

    it('carries the provisional draft revision into every dispatch', async () => {
      modeResolver.resolve.mockResolvedValue({
        draftRevisionId: 'draft-1',
        mode: 'provisional_brand',
      });
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await run();

      for (const [request] of seam.generate.mock.calls)
        expect(request.input).toMatchObject({
          draftRevisionId: 'draft-1',
          mode: 'provisional_brand',
        });
    });

    it('patches each placeholder with its text, receipt id and receipt state as its dispatch finishes', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      const { posts } = await run();

      for (const [index, post] of posts.entries())
        expect(store.get(String(post.id))).toMatchObject({
          brandedReceiptId: `receipt-${posts[0].groupId}-${index}`,
          brandedReceiptState: 'needs_review',
          description: `Generated ${index}`,
          targetExecutionState: TargetExecutionState.DRAFT,
        });
      expect(websocket.emit).toHaveBeenCalledWith(
        expect.stringContaining(String(posts[0].id)),
        expect.objectContaining({
          brandedReceipt: expect.objectContaining({
            compliance: 'unverified',
            state: 'needs_review',
          }),
          status: Status.COMPLETED,
        }),
        { brandId, organizationId, startedBy: userId },
      );
    });

    it('tells later dispatches what the run already wrote', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await run();

      const prompts = seam.generate.mock.calls.map(
        ([request]) => request.input.originalPrompt as string,
      );
      expect(prompts[0]).not.toContain('Already written');
      expect(prompts[2]).toContain('Generated 0');
      expect(prompts[2]).toContain('Generated 1');
    });

    it('carves a hold per dispatch and charges only dispatches the provider accepted', async () => {
      seam.generate.mockImplementation(
        seamAnswers(async (_request, call) =>
          call === 1 ? { attempt: null, stop: 'no_approved_revision' } : 'ok',
        ),
      );

      const { posts } = await run();

      const key = (index: number) => `${posts[0].groupId}:${index}`;
      expect(billing.bindDispatch).toHaveBeenCalledTimes(3);
      expect(billing.settleDispatch).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        `hold:${key(0)}`,
        key(0),
      );
      expect(billing.settleDispatch).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        `hold:${key(2)}`,
        key(2),
      );
      // The stopped dispatch never reached the provider, so its hold goes back.
      expect(billing.releaseDispatch).toHaveBeenCalledWith(
        expect.anything(),
        `hold:${key(1)}`,
      );
      expect(billing.settleDispatch).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        `hold:${key(1)}`,
        key(1),
      );
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
    });

    it('charges a stopped dispatch that recorded a provider attempt', async () => {
      seam.generate.mockImplementation(
        seamAnswers(async (_request, call) =>
          call === 0 ? { stop: 'channel_limit_exceeded' } : 'ok',
        ),
      );

      const { posts } = await run({ count: 2 });

      expect(billing.settleDispatch).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        `hold:${posts[0].groupId}:0`,
        `${posts[0].groupId}:0`,
      );
      expect(billing.releaseDispatch).not.toHaveBeenCalled();
    });

    it('lets the other posts continue when one dispatch fails, and shows its reason', async () => {
      seam.generate.mockImplementation(
        seamAnswers(async (_request, call) =>
          call === 1 ? { stop: 'channel_limit_exceeded' } : 'ok',
        ),
      );

      const { posts } = await run();

      expect(seam.generate).toHaveBeenCalledTimes(3);
      expect(store.get(String(posts[0].id))).toMatchObject({
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(store.get(String(posts[2].id))).toMatchObject({
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(store.get(String(posts[1].id))).toMatchObject({
        brandedReceiptId: `receipt-${posts[0].groupId}-1`,
        brandedReceiptState: 'blocked',
        targetError: expect.objectContaining({
          code: 'channel_limit_exceeded',
          isRetryable: true,
          message: expect.stringContaining('limits'),
        }),
        targetExecutionState: TargetExecutionState.FAILED,
      });
      expect(websocket.emit).toHaveBeenCalledWith(
        expect.stringContaining(String(posts[1].id)),
        expect.objectContaining({
          reasonCode: 'channel_limit_exceeded',
          status: Status.FAILED,
        }),
        { brandId, organizationId, startedBy: userId },
      );
      expect(activityRecorder.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          value: expect.stringContaining('"completedCount":2'),
        }),
      );
    });

    it('fails only its own post on a thrown seam error and never charges it', async () => {
      seam.generate.mockImplementation(
        seamAnswers(async (_request, call) => (call === 0 ? 'throw' : 'ok')),
      );

      const { posts } = await run({ count: 2 });

      expect(store.get(String(posts[0].id))).toMatchObject({
        targetError: expect.objectContaining({
          code: 'skill_context_unavailable',
        }),
        targetExecutionState: TargetExecutionState.FAILED,
      });
      expect(store.get(String(posts[1].id))).toMatchObject({
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(billing.settleDispatch).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        `hold:${posts[0].groupId}:0`,
        expect.anything(),
      );
    });

    it('uses the org own key and the single hold-free path for BYOK runs', async () => {
      billing.reserveRun.mockResolvedValue(
        funding({
          apiKey: 'byok-key',
          creditsPerDispatch: 0,
          poolReservationId: null,
        }),
      );
      billing.bindDispatch.mockResolvedValue(null);
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await run({ count: 1 });

      const [request] = seam.generate.mock.calls[0];
      await expect(request.resolveApiKey('openai/gpt-5-mini')).resolves.toBe(
        'byok-key',
      );
      expect(billing.settleDispatch).not.toHaveBeenCalled();
    });

    it('marks every placeholder failed and still returns the hold when the run cannot start', async () => {
      activityRecorder.record.mockRejectedValueOnce(new Error('activity down'));

      const { posts } = await run();

      for (const post of posts)
        expect(store.get(String(post.id))).toMatchObject({
          targetExecutionState: TargetExecutionState.FAILED,
        });
      expect(seam.generate).not.toHaveBeenCalled();
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
    });

    it('records remix lineage and binds the learning decision of a completed post', async () => {
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      await service.start(
        { ...dto, count: 1, trendId: 'trend-1' } as never,
        identity,
      );
      await runner.process(
        queue.enqueue.mock.calls.at(-1)?.[0] as AccountGenerationJobData,
      );

      expect(lineage.recordPostRemixLineage).toHaveBeenCalledWith(
        expect.objectContaining({
          draftType: 'tweet',
          metadata: expect.objectContaining({ trendId: 'trend-1' }),
        }),
      );
      expect(learning.bindArtifact).toHaveBeenCalledTimes(1);
    });
  });

  describe('thread runs', () => {
    it('makes one dispatch whose receipt binds the whole thread', async () => {
      seam.generateThread.mockImplementation(seamAnswers(async () => 'ok'));

      const { posts } = await run({ count: 3, format: 'thread' });

      expect(seam.generate).not.toHaveBeenCalled();
      expect(seam.generateThread).toHaveBeenCalledTimes(1);
      const [request] = seam.generateThread.mock.calls[0];
      expect(request.input).toMatchObject({
        candidateIndex: 0,
        contentType: 'thread',
        format: 'thread',
        runId: String(posts[0].groupId),
      });
      expect(
        posts.map((post) => store.get(String(post.id))?.description),
      ).toEqual(['Post one', 'Post two', 'Post three']);
      for (const post of posts)
        expect(store.get(String(post.id))).toMatchObject({
          brandedReceiptState: 'needs_review',
          targetExecutionState: TargetExecutionState.DRAFT,
        });
    });

    it('accepts only a thread with exactly the requested posts', async () => {
      seam.generateThread.mockImplementation(async (request) => {
        expect(request.acceptText('One\n\nTwo')).toBe(false);
        expect(request.acceptText('One\n\nTwo\n\nThree')).toBe(true);
        expect(request.acceptText('One\n\nTwo\n\nThree\n\nFour')).toBe(false);
        return {
          hasNewDispatch: false,
          kind: 'stopped',
          postId: null,
          reasonCode: 'channel_limit_exceeded',
          receipt: receipt('r', { attempt: null, state: 'failed' }),
        };
      });

      const { posts } = await run({ count: 3, format: 'thread' });

      for (const post of posts)
        expect(store.get(String(post.id))).toMatchObject({
          targetExecutionState: TargetExecutionState.FAILED,
        });
    });
  });

  describe('retry', () => {
    const requestKey = '7b1f6a3e-2c54-4d0e-9a8b-3f1c2d4e5a60';

    async function failedRun(overrides: Parameters<typeof run>[0] = {}) {
      seam.generate.mockImplementation(
        seamAnswers(async (_request, call) =>
          call === 1 ? { stop: 'channel_limit_exceeded' } : 'ok',
        ),
      );
      if (overrides.format === 'thread')
        seam.generateThread.mockImplementationOnce(async () => ({
          hasNewDispatch: false,
          kind: 'stopped',
          postId: null,
          reasonCode: 'provider_output_empty',
          receipt: receipt('r', { attempt: null, state: 'failed' }),
        }));
      const { posts } = await run(overrides);
      vi.clearAllMocks();
      for (const method of Object.values(queue))
        method.mockReset().mockResolvedValue(undefined);
      billing.queuedApiKey
        .mockReset()
        .mockImplementation(
          async (_model: string, _scope: unknown, isByok: boolean) =>
            isByok ? 'byok-key' : undefined,
        );
      billing.reserveRun.mockResolvedValue(
        funding({ poolReservationId: 'pool-2' }),
      );
      billing.bindDispatch.mockImplementation(
        async (_f: unknown, _s: unknown, key: string) => `hold:${key}`,
      );
      return posts;
    }

    async function retryAndSettle(postId: string) {
      const claimed = await service.retry(postId, requestKey, identity);
      // The retry's dispatch runs detached; flush its microtasks.
      await vi.waitFor(() => expect(billing.releaseRun).toHaveBeenCalled());
      return claimed;
    }

    it('re-dispatches the failed post under the new request key, linked to the run', async () => {
      const posts = await failedRun();
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));
      const groupId = String(posts[0].groupId);

      const claimed = await retryAndSettle(String(posts[1].id));

      expect(claimed).toMatchObject({
        id: posts[1].id,
        targetExecutionState: TargetExecutionState.PUBLISHING,
      });
      expect(billing.reserveRun).toHaveBeenCalledWith(
        expect.objectContaining({ dispatchCount: 1, runId: requestKey }),
      );
      const [request] = seam.generate.mock.calls[0];
      expect(request.input).toMatchObject({
        candidateIndex: 0,
        parentRequestId: groupId,
        requestKey,
        runId: groupId,
      });
      expect(request.input.originalPrompt).toContain('post 2 of 3');
      expect(request.input.originalPrompt).toContain('Generated 0');
      expect(store.get(String(posts[1].id))).toMatchObject({
        brandedReceiptId: `receipt-${requestKey}-0`,
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(store.get(String(posts[1].id))?.targetError).toEqual(
        Prisma.JsonNull,
      );
      expect(seam.generate).toHaveBeenCalledTimes(1);
    });

    it('clears the stopped reason when it claims the placeholder', async () => {
      const posts = await failedRun();
      seam.generate.mockImplementation(seamAnswers(async () => 'ok'));

      await retryAndSettle(String(posts[1].id));

      expect(postsService.patchOneWhere).toHaveBeenCalledWith(
        expect.objectContaining({
          id: posts[1].id,
          organizationId,
          targetExecutionState: TargetExecutionState.FAILED,
        }),
        expect.objectContaining({ targetError: Prisma.JsonNull }),
        expect.anything(),
      );
    });

    it('retries a whole thread from any of its failed posts', async () => {
      const posts = await failedRun({ count: 3, format: 'thread' });
      seam.generateThread.mockImplementation(seamAnswers(async () => 'ok'));

      await retryAndSettle(String(posts[2].id));

      expect(seam.generateThread).toHaveBeenCalledTimes(1);
      const [request] = seam.generateThread.mock.calls[0];
      expect(request.input).toMatchObject({ format: 'thread', requestKey });
      for (const post of posts)
        expect(store.get(String(post.id))).toMatchObject({
          targetExecutionState: TargetExecutionState.DRAFT,
        });
    });

    it('refuses a post that is not a failed account-generation placeholder', async () => {
      const posts = await failedRun();

      await expect(
        service.retry(String(posts[0].id), requestKey, identity),
      ).rejects.toMatchObject({ message: 'account_generation_not_retryable' });

      store.set('foreign', {
        id: 'foreign',
        source: 'manual',
        targetExecutionState: TargetExecutionState.FAILED,
      });
      await expect(
        service.retry('foreign', requestKey, identity),
      ).rejects.toMatchObject({ message: 'account_generation_not_retryable' });
      expect(billing.reserveRun).not.toHaveBeenCalled();
    });

    it('returns the hold when another request already claimed the placeholder', async () => {
      const posts = await failedRun();
      postsService.patchOneWhere.mockResolvedValueOnce(null);

      await expect(
        service.retry(String(posts[1].id), requestKey, identity),
      ).rejects.toMatchObject({ message: 'account_generation_claimed' });
      expect(billing.releaseRun).toHaveBeenCalledTimes(1);
      expect(seam.generate).not.toHaveBeenCalled();
    });

    it('refuses with the funding error before claiming anything', async () => {
      const posts = await failedRun();
      billing.reserveRun.mockRejectedValueOnce(
        new HttpException('Insufficient credits', HttpStatus.PAYMENT_REQUIRED),
      );

      await expect(
        service.retry(String(posts[1].id), requestKey, identity),
      ).rejects.toMatchObject({ status: HttpStatus.PAYMENT_REQUIRED });
      expect(postsService.patchOneWhere).not.toHaveBeenCalled();
    });

    it('keeps the original hold when the retry key is still in progress elsewhere', async () => {
      const posts = await failedRun();
      seam.generate.mockImplementation(async () => ({
        hasNewDispatch: false,
        kind: 'in_progress',
        receipt: receipt('r', { state: 'dispatched' }),
      }));

      await service.retry(String(posts[1].id), requestKey, identity);
      await vi.waitFor(() => expect(seam.generate).toHaveBeenCalled());
      await new Promise((resolve) => setImmediate(resolve));

      expect(billing.releaseRun).not.toHaveBeenCalled();
      expect(store.get(String(posts[1].id))).toMatchObject({
        targetExecutionState: TargetExecutionState.PUBLISHING,
      });
    });
  });
});
