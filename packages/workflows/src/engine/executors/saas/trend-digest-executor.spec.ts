import { getActionDefinition } from '@genfeedai/actions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compileActionContract } from '../../validation/action-contract';
import type { ExecutionContext } from '../../execution/engine';
import type { ExecutableNode } from '../../types';
import type { ExecutorInput } from '../base-executor';
import {
  type DigestCreditsChecker,
  type DigestIdempotencyGuard,
  type DigestOwnerResolver,
  type DigestRenderer,
  type DigestTrendsProvider,
  type TrendDigestEntry,
  TrendDigestExecutor,
  type TrendDigestReadyOutput,
  type TrendDigestSkippedOutput,
} from './trend-digest-executor';

function assertOutputContract(output: unknown): void {
  const action = getActionDefinition('trendDigest');
  if (!action) throw new Error('Missing action trendDigest');
  compileActionContract('trendDigest', {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  }).validateOutput(output, {
    nodeId: 'node',
    runId: 'run',
    workflowId: 'workflow',
    workflowVersionId: 'version',
  });
}

const SAMPLE_TRENDS: TrendDigestEntry[] = [
  { platform: 'tiktok', topic: 'Dancing cats', type: 'video', viralScore: 92 },
];

function makeInput(config: Record<string, unknown> = {}): ExecutorInput {
  const node: ExecutableNode = {
    config,
    id: 'digest-1',
    inputs: [],
    label: 'Trend Digest',
    type: 'trendDigest',
  };
  const context: ExecutionContext = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'wf-1',
    workflowVersionId: 'wf-1-v1',
  };
  return { context, inputs: new Map(), node };
}

interface Mocks {
  ownerResolver: ReturnType<typeof vi.fn>;
  trendsProvider: ReturnType<typeof vi.fn>;
  idempotencyGuard: ReturnType<typeof vi.fn>;
  creditsChecker: ReturnType<typeof vi.fn>;
  renderer: ReturnType<typeof vi.fn>;
}

function wire(executor: TrendDigestExecutor): Mocks {
  const ownerResolver = vi
    .fn()
    .mockResolvedValue({ email: 'owner@org.com', userId: 'user-1' });
  const trendsProvider = vi.fn().mockResolvedValue({
    sourceTopicCount: SAMPLE_TRENDS.length,
    trends: SAMPLE_TRENDS,
  });
  const idempotencyGuard = vi.fn().mockResolvedValue(true);
  const creditsChecker = vi.fn().mockResolvedValue(true);
  const renderer = vi
    .fn()
    .mockReturnValue({ html: '<p>digest</p>', subject: 'Daily trends' });

  executor.setOwnerResolver(ownerResolver as unknown as DigestOwnerResolver);
  executor.setTrendsProvider(trendsProvider as unknown as DigestTrendsProvider);
  executor.setIdempotencyGuard(
    idempotencyGuard as unknown as DigestIdempotencyGuard,
  );
  executor.setCreditsChecker(creditsChecker as unknown as DigestCreditsChecker);
  executor.setRenderer(renderer as unknown as DigestRenderer);

  return {
    creditsChecker,
    idempotencyGuard,
    ownerResolver,
    renderer,
    trendsProvider,
  };
}

describe('TrendDigestExecutor', () => {
  let executor: TrendDigestExecutor;
  let mocks: Mocks;

  beforeEach(() => {
    executor = new TrendDigestExecutor();
    mocks = wire(executor);
  });

  it('throws when dependencies are not configured', async () => {
    const fresh = new TrendDigestExecutor();
    await expect(fresh.execute(makeInput())).rejects.toThrow(
      'Trend digest dependencies not configured',
    );
  });

  it('produces a ready payload on the happy path (no charge in node)', async () => {
    const result = await executor.execute(
      makeInput({ creditCost: 5, headerTitle: 'Morning brief' }),
    );
    const data = result.data as TrendDigestReadyOutput;
    expect(data.skipped).toBe(false);
    expect(data).toMatchObject({
      creditCost: 5,
      html: '<p>digest</p>',
      orgId: 'org-1',
      ownerUserId: 'user-1',
      subject: 'Daily trends',
      to: 'owner@org.com',
    });
    expect(mocks.renderer).toHaveBeenCalledWith(
      SAMPLE_TRENDS,
      expect.objectContaining({ headerTitle: 'Morning brief' }),
    );
  });

  it('keys the idempotency marker by workflow id and UTC date', async () => {
    await executor.execute(makeInput());
    const key = mocks.idempotencyGuard.mock.calls[0]?.[0] as string;
    expect(key).toMatch(/^workflow-digest:wf-1:\d{4}-\d{2}-\d{2}$/);
  });

  it.each([
    [
      'a bare skip',
      () => mocks.ownerResolver.mockResolvedValueOnce({ email: null }),
    ],
    [
      'a filtered skip',
      () =>
        mocks.trendsProvider.mockResolvedValueOnce({
          sourceTopicCount: 50,
          trends: [],
        }),
    ],
    ['a ready digest', () => undefined],
  ])('returns %s that the action contract accepts', async (_label, arrange) => {
    arrange();

    const result = await executor.execute(makeInput({ creditCost: 5 }));

    assertOutputContract(result.data);
  });

  it('skips with no-owner-email and never acquires the marker', async () => {
    mocks.ownerResolver.mockResolvedValueOnce({ email: null, userId: null });
    const result = await executor.execute(makeInput());
    expect((result.data as TrendDigestSkippedOutput).reason).toBe(
      'no-owner-email',
    );
    expect(mocks.idempotencyGuard).not.toHaveBeenCalled();
  });

  it('skips with already-ran-today when the marker is already held', async () => {
    mocks.idempotencyGuard.mockResolvedValueOnce(false);
    const result = await executor.execute(makeInput());
    expect((result.data as TrendDigestSkippedOutput).reason).toBe(
      'already-ran-today',
    );
    expect(mocks.creditsChecker).not.toHaveBeenCalled();
    expect(mocks.trendsProvider).not.toHaveBeenCalled();
  });

  it('skips with insufficient-credits without fetching trends', async () => {
    mocks.creditsChecker.mockResolvedValueOnce(false);
    const result = await executor.execute(makeInput());
    expect((result.data as TrendDigestSkippedOutput).reason).toBe(
      'insufficient-credits',
    );
    expect(mocks.trendsProvider).not.toHaveBeenCalled();
  });

  it('skips with no-trends and does not render when the corpus is empty', async () => {
    mocks.trendsProvider.mockResolvedValueOnce({
      sourceTopicCount: 0,
      trends: [],
    });
    const result = await executor.execute(makeInput());
    expect((result.data as TrendDigestSkippedOutput).reason).toBe('no-trends');
    expect(result.metadata).toMatchObject({
      reason: 'no-trends',
      skipped: true,
    });
    expect(mocks.renderer).not.toHaveBeenCalled();
  });

  it('skips with nothing-new when every trend was already in an earlier digest', async () => {
    mocks.trendsProvider.mockResolvedValueOnce({
      alreadySentCount: 1,
      sourceTopicCount: 1,
      trends: [],
    });
    const result = await executor.execute(makeInput());
    expect((result.data as TrendDigestSkippedOutput).reason).toBe(
      'nothing-new',
    );
    expect(mocks.renderer).not.toHaveBeenCalled();
  });

  it('explains a skip when source topics miss the viral and platform filters', async () => {
    mocks.trendsProvider.mockResolvedValueOnce({
      sourceTopicCount: 50,
      trends: [],
    });
    const result = await executor.execute(
      makeInput({ minViralScore: 70, platforms: ['youtube'] }),
    );
    const reason =
      'no-matching-trends: 50 source topics, none met minViralScore 70 on platforms youtube';

    expect((result.data as TrendDigestSkippedOutput).reason).toBe(reason);
    expect(result.data).toMatchObject({
      minViralScore: 70,
      platforms: ['youtube'],
      skipped: true,
      sourceTopicCount: 50,
    });
    expect(result.metadata).toMatchObject({
      minViralScore: 70,
      platforms: ['youtube'],
      reason,
      skipped: true,
      sourceTopicCount: 50,
    });
    expect(mocks.renderer).not.toHaveBeenCalled();
  });

  it('omits the platform clause when the digest is not platform-filtered', async () => {
    mocks.trendsProvider.mockResolvedValueOnce({
      sourceTopicCount: 1,
      trends: [],
    });
    const result = await executor.execute(makeInput({ platforms: [] }));

    expect((result.data as TrendDigestSkippedOutput).reason).toBe(
      'no-matching-trends: 1 source topic, none met minViralScore 70',
    );
  });
});
