import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import type { ByokService } from '@api/services/byok/byok.service';
import { VexqoAdsService } from '@api/services/integrations/vexqo/vexqo-ads.service';
import { ResearchScanService } from '@api/services/research-access/research-scan.service';
import { SubscriptionTier } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import type { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();
  return { ...actual, isSaaS: vi.fn(() => true) };
});

const ORG = 'enabled-org';
const START = new Date('2026-12-05T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

type Row = { createdAt: Date; id: string; isDeleted: boolean };

/** The one-table slice of Prisma the scan service reads and writes. */
function scanTable() {
  const rows: Row[] = [];
  const prisma = {
    $queryRaw: async () => [],
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) =>
      callback(prisma),
    researchScan: {
      create: async ({ data }: { data: Omit<Row, 'id'> }) => {
        rows.push({ ...data, id: `scan-${rows.length + 1}` });
        return { id: `scan-${rows.length}` };
      },
      findMany: async () =>
        rows
          .filter((row) => !row.isDeleted)
          .map((row) => ({ createdAt: row.createdAt })),
      updateMany: async ({ where }: { where: { id: string } }) => {
        const found = rows.filter((row) => row.id === where.id);
        for (const row of found) row.isDeleted = true;
        return { count: found.length };
      },
    },
  };
  return { prisma, rows };
}

function setup() {
  const { prisma, rows } = scanTable();
  const scans = new ResearchScanService(
    prisma as never,
    {
      resolve: vi.fn().mockResolvedValue({
        decision: { isAllowed: true, reason: 'active_paid' },
        tier: SubscriptionTier.PRO,
      }),
    } as never,
    { error: vi.fn(), warn: vi.fn() } as never,
  );
  const http = {
    get: vi.fn().mockReturnValue(
      of({
        data: {
          ads: [],
          search_information: {
            ads_returned: 0,
            has_more: false,
            next_cursor: null,
            refused_requests: 0,
          },
        },
      }),
    ),
  };
  const vexqo = new VexqoAdsService(
    http as unknown as HttpService,
    {
      incrementUsage: vi.fn().mockResolvedValue(undefined),
      lookupApiKey: vi.fn().mockResolvedValue({ apiKey: 'fixture-key' }),
    } as unknown as ByokService,
    { warn: vi.fn() } as unknown as LoggerService,
  );
  const poll = (at: Date, query = 'coffee', limit = 3) =>
    scans.runScan(
      { library: 'ads', organizationId: ORG },
      () => vexqo.fetchCreatives({ limit, organizationId: ORG, query }),
      at,
    );
  return { http, poll, rows };
}

describe('Vexqo polls and the ads scan limit', () => {
  it('counts every poll, so the sixth one on Pro is refused', async () => {
    const { http, poll, rows } = setup();
    for (let scan = 0; scan < 5; scan += 1) {
      await poll(new Date(START.getTime() + scan * HOUR_MS));
    }

    const refusal = await poll(new Date(START.getTime() + 5 * HOUR_MS)).catch(
      (error: unknown) => error,
    );

    expect(refusal).toBeInstanceOf(ResearchScanLimitReachedException);
    expect((refusal as ResearchScanLimitReachedException).getStatus()).toBe(
      429,
    );
    expect(
      (refusal as ResearchScanLimitReachedException).getResponse(),
    ).toMatchObject({ code: 'research_scan_limit_reached' });
    expect(http.get).toHaveBeenCalledTimes(5);
    expect(rows.filter((row) => !row.isDeleted)).toHaveLength(5);
  });

  it('keeps the scan when Vexqo answers with an error', async () => {
    const { http, poll, rows } = setup();
    http.get.mockReturnValue(throwError(() => ({ response: { status: 402 } })));

    await expect(poll(START)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(rows.filter((row) => !row.isDeleted)).toHaveLength(1);
  });

  it('gives the scan back when the poll is rejected before any request', async () => {
    const { http, poll, rows } = setup();

    await expect(poll(START, 'x'.repeat(101))).rejects.toMatchObject({
      status: 400,
    });

    expect(http.get).not.toHaveBeenCalled();
    expect(rows.filter((row) => !row.isDeleted)).toHaveLength(0);
  });
});
