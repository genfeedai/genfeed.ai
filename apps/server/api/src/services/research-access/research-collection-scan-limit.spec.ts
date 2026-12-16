import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import type { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import { SubscriptionTier } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResearchAccessService } from './research-access.service';
import { ResearchCollectionJobService } from './research-collection-job.service';
import { ResearchCollectionRunner } from './research-collection-runner.service';
import {
  type ResearchScanGrant,
  runWithResearchScanGrant,
} from './research-scan.context';
import { ResearchScanService } from './research-scan.service';

vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();
  return { ...actual, isSaaS: vi.fn(() => true) };
});

const ORG = 'org-1';
const ACTOR_ID = 'apify/facebook-ads-scraper';
const START = new Date('2026-12-05T12:00:00.000Z');

type ScanRow = {
  createdAt: Date;
  id: string;
  isDeleted: boolean;
  library: string;
  organizationId: string;
  subjectKey: string | null;
};

type JobRow = Record<string, unknown>;

function matchesWhere(
  candidate: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  for (const [key, expected] of Object.entries(where)) {
    if (key === 'OR') {
      const branches = expected as Record<string, unknown>[];
      if (!branches.some((branch) => matchesWhere(candidate, branch))) {
        return false;
      }
      continue;
    }
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date)
    ) {
      const filter = expected as { gt?: Date; in?: unknown[]; lte?: Date };
      const value = candidate[key];
      if (
        filter.gt &&
        (!(value instanceof Date) || value.getTime() <= filter.gt.getTime())
      ) {
        return false;
      }
      if (
        filter.lte &&
        (!(value instanceof Date) || value.getTime() > filter.lte.getTime())
      ) {
        return false;
      }
      if (filter.in && !filter.in.includes(value)) return false;
      continue;
    }
    if (candidate[key] !== expected) return false;
  }
  return true;
}

function createHarness() {
  const scanRows: ScanRow[] = [];
  const jobRows: JobRow[] = [];

  const prisma = {
    $queryRaw: async () => [],
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) =>
      callback(prisma),
    researchCollectionJob: {
      create: async ({ data }: { data: JobRow }) => {
        const row: JobRow = {
          actualCostMicroUsd: null,
          datasetId: null,
          reconciledAt: null,
          reservationKey: null,
          reservedMicroUsd: null,
          startAttemptedAt: null,
          terminalReason: null,
          upstreamRunId: null,
          usageKey: null,
          ...data,
          id: `job-${jobRows.length + 1}`,
        };
        jobRows.push(row);
        return { ...row };
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const found = jobRows.find((row) => matchesWhere(row, where));
        return found ? { ...found } : null;
      },
      updateMany: async ({
        data,
        where,
      }: {
        data: Record<string, unknown>;
        where: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const row of jobRows) {
          if (matchesWhere(row, where)) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    researchScan: {
      create: async ({ data }: { data: Omit<ScanRow, 'id'> }) => {
        const row: ScanRow = { ...data, id: `scan-${scanRows.length + 1}` };
        scanRows.push(row);
        return { id: row.id };
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        scanRows
          .filter((row) => matchesWhere(row, where))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((row) => ({ createdAt: row.createdAt })),
      updateMany: async ({
        data,
        where,
      }: {
        data: { isDeleted: boolean };
        where: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const row of scanRows) {
          if (matchesWhere(row, where)) {
            row.isDeleted = data.isDeleted;
            count += 1;
          }
        }
        return { count };
      },
    },
  };

  const access = {
    decide: vi.fn().mockResolvedValue({
      isAllowed: true,
      reason: 'scan_grant',
    }),
    resolve: vi.fn().mockResolvedValue({
      decision: { isAllowed: false, reason: 'research_paid_access_required' },
      tier: SubscriptionTier.FREE,
    }),
  };

  const logger = createMockLogger();
  const scans = new ResearchScanService(
    prisma as never,
    access as never,
    logger,
  );
  const http = { get: vi.fn(), post: vi.fn() };
  const runner = new ResearchCollectionRunner(
    access as unknown as ResearchAccessService,
    new ResearchCollectionJobService(prisma as never),
    {
      assertCollectionAdmission: vi.fn(),
      assertRegisteredHostedActor: vi.fn(),
      buildActorRunUrl: vi
        .fn()
        .mockReturnValue('https://api.apify.com/v2/acts/run'),
      logRunFinished: vi.fn(),
      logRunStarted: vi.fn(),
      normalizeActorId: vi.fn().mockReturnValue('apify~facebook-ads-scraper'),
      recordCollectionFailure: vi.fn(),
      resolveCollectionToken: vi
        .fn()
        .mockResolvedValue({ source: 'hosted', token: 'token' }),
      runActor: vi.fn(),
    } as unknown as ApifyBaseService,
    http as unknown as HttpService,
    logger,
  );

  const activeScans = () => scanRows.filter((row) => !row.isDeleted);

  return { activeScans, http, jobRows, runner, scans };
}

function mockStart(runId: string) {
  return of({
    data: {
      data: {
        defaultDatasetId: `dataset-${runId}`,
        id: runId,
        status: 'RUNNING',
      },
    },
  });
}

function mockTerminalRun(
  runId: string,
  status: string,
  usageTotalUsd: number | undefined,
) {
  return of({
    data: {
      data: {
        defaultDatasetId: `dataset-${runId}`,
        id: runId,
        status,
        usageTotalUsd,
      },
    },
  });
}

describe('ResearchCollectionRunner and ResearchScanService (#11752)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
    vi.setTimerTickMode('nextTimerAsync');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['FAILED', 'ABORTED', 'TIMED-OUT'])(
    'releases the scan when the actor ends %s with confirmed zero cost before any ad is read',
    async (status) => {
      const { activeScans, http, jobRows, runner, scans } = createHarness();
      http.post.mockReturnValueOnce(mockStart('run-1'));
      http.get.mockReturnValue(mockTerminalRun('run-1', status, 0));

      await expect(
        scans.runScan(
          { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
          () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
          START,
        ),
      ).rejects.toThrow(`ended with status: ${status}`);

      expect(activeScans()).toHaveLength(0);
      expect(jobRows[0]).toMatchObject({
        actualCostMicroUsd: 0,
        status: 'failed',
        terminalReason: `run_${status.toLowerCase()}`,
      });

      const [, adsStatus] = await scans.getStatuses(ORG, START);
      expect(adsStatus).toMatchObject({ remaining: 1, used: 0 });
    },
  );

  it('keeps the scan when a failed actor run incurred provider cost', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post.mockReturnValueOnce(mockStart('run-1'));
    http.get.mockReturnValueOnce(mockTerminalRun('run-1', 'FAILED', 0.004));

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
        START,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(activeScans()).toHaveLength(1);
    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme-2' }),
        START,
      ),
    ).rejects.toBeInstanceOf(ResearchScanLimitReachedException);
  });

  it('keeps the scan and records the cost when a failed run reads zero for its first ten seconds', async () => {
    const { activeScans, http, jobRows, runner, scans } = createHarness();
    const endedAt = Date.now();
    http.post.mockReturnValueOnce(mockStart('run-1'));
    http.get.mockImplementation(() =>
      mockTerminalRun(
        'run-1',
        'FAILED',
        Date.now() - endedAt < 10_000 ? 0 : 0.004,
      ),
    );

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
        START,
      ),
    ).rejects.toThrow('ended with status: FAILED');

    expect(activeScans()).toHaveLength(1);
    expect(jobRows[0]).toMatchObject({
      actualCostMicroUsd: 4_000,
      status: 'failed',
    });
  });

  it.each([
    ['has no cost', () => mockTerminalRun('run-1', 'FAILED', undefined)],
    ['cannot be read', () => throwError(() => new Error('Upstream error'))],
  ])(
    'keeps the scan when the second look at a zero cost %s',
    async (_case, secondRead) => {
      const { activeScans, http, runner, scans } = createHarness();
      http.post.mockReturnValueOnce(mockStart('run-1'));
      http.get
        .mockReturnValueOnce(mockTerminalRun('run-1', 'FAILED', 0))
        .mockImplementation(secondRead);

      await expect(
        scans.runScan(
          { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
          () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
          START,
        ),
      ).rejects.toThrow();

      expect(activeScans()).toHaveLength(1);
    },
  );

  it('keeps the scan when a failed actor run has unverified cost', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post.mockReturnValueOnce(mockStart('run-1'));
    http.get.mockReturnValueOnce(mockTerminalRun('run-1', 'FAILED', undefined));

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
        START,
      ),
    ).rejects.toThrow('research_collection_cost_unverified');

    expect(activeScans()).toHaveLength(1);
  });

  it('keeps the scan when the actor succeeded with zero cost and zero ads', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post.mockReturnValueOnce(mockStart('run-1'));
    http.get
      .mockReturnValueOnce(mockTerminalRun('run-1', 'SUCCEEDED', 0))
      .mockReturnValueOnce(of({ data: [] }));

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
        START,
      ),
    ).resolves.toEqual([]);

    expect(activeScans()).toHaveLength(1);
  });

  it('keeps the scan when one run in a multi-country scan succeeded and another failed at zero cost', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post
      .mockReturnValueOnce(mockStart('run-us'))
      .mockReturnValueOnce(mockStart('run-gb'));
    http.get
      .mockReturnValueOnce(mockTerminalRun('run-us', 'SUCCEEDED', 0.01))
      .mockReturnValueOnce(of({ data: [{ id: 'ad-1' }] }))
      .mockReturnValue(mockTerminalRun('run-gb', 'FAILED', 0));

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        async () => {
          await runner.run(ORG, ACTOR_ID, { country: 'US', query: 'acme' });
          await runner.run(ORG, ACTOR_ID, { country: 'GB', query: 'acme' });
        },
        START,
      ),
    ).rejects.toThrow('ended with status: FAILED');

    expect(activeScans()).toHaveLength(1);
  });

  it('releases the scan when every run in a multi-country scan failed at zero cost', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post
      .mockReturnValueOnce(mockStart('run-us'))
      .mockReturnValueOnce(mockStart('run-gb'));
    http.get
      .mockReturnValueOnce(mockTerminalRun('run-us', 'FAILED', 0))
      .mockReturnValueOnce(mockTerminalRun('run-gb', 'TIMED-OUT', 0))
      .mockReturnValueOnce(mockTerminalRun('run-us', 'FAILED', 0))
      .mockReturnValueOnce(mockTerminalRun('run-gb', 'TIMED-OUT', 0));

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        async () => {
          const results = await Promise.allSettled([
            runner.run(ORG, ACTOR_ID, { country: 'US', query: 'acme' }),
            runner.run(ORG, ACTOR_ID, { country: 'GB', query: 'acme' }),
          ]);
          const rejected = results.find((r) => r.status === 'rejected');
          if (rejected && rejected.status === 'rejected') throw rejected.reason;
        },
        START,
      ),
    ).rejects.toThrow('ended with status');

    expect(activeScans()).toHaveLength(0);
  });

  it('never clears a grant whose earlier run already marked hasStartedRun', async () => {
    const { http, runner } = createHarness();
    http.post.mockReturnValueOnce(mockStart('run-1'));
    http.get.mockReturnValue(mockTerminalRun('run-1', 'FAILED', 0));

    const grant: ResearchScanGrant = {
      hasStartedRun: true,
      library: 'ads',
      organizationId: ORG,
      scanId: 'scan-1',
    };

    await expect(
      runWithResearchScanGrant(grant, () =>
        runner.run(ORG, ACTOR_ID, { query: 'acme' }),
      ),
    ).rejects.toThrow('ended with status: FAILED');

    expect(grant.hasStartedRun).toBe(true);
  });

  it('keeps the scan when start is ambiguous (503) even if a later call fails at zero cost', async () => {
    const { activeScans, http, runner, scans } = createHarness();
    http.post.mockReturnValueOnce(
      throwError(() =>
        Object.assign(new Error('Upstream error'), {
          response: { status: 503 },
        }),
      ),
    );

    await expect(
      scans.runScan(
        { library: 'ads', organizationId: ORG, subjectKey: 'watch-1' },
        () => runner.run(ORG, ACTOR_ID, { query: 'acme' }),
        START,
      ),
    ).rejects.toThrow('research_collection_recovery_pending');

    expect(activeScans()).toHaveLength(1);
  });
});
