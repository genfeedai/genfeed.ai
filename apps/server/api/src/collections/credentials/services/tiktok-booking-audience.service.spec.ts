import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

function createHarness(answer: () => Promise<unknown>) {
  const tables = createInMemoryTables({});
  for (const [id, organizationId, platform] of [
    ['tiktok-1', 'org-1', 'TIKTOK'],
    ['tiktok-2', 'org-1', 'TIKTOK'],
    ['x-1', 'org-1', 'TWITTER'],
    ['foreign', 'org-2', 'TIKTOK'],
  ])
    tables.insert('credential', { id, organizationId, platform });
  const asked: unknown[] = [];
  const warnings: unknown[] = [];
  const service = new TikTokBookingAudienceService(
    asPrismaService(createInMemoryPrisma(tables, {}) as object),
    createMockLogger({
      warn: (_message: string, details: unknown) => {
        warnings.push(details);
      },
    }),
    {
      get: () => ({
        refresh: (request: unknown) => {
          asked.push(request);
          return answer();
        },
      }),
    } as unknown as ModuleRef,
  );
  return { asked, service, warnings };
}

describe('TikTokBookingAudienceService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks once per TikTok account of the caller's organization", async () => {
    const { asked, service } = createHarness(async () => {});

    await service.refreshForBooking('org-1', [
      'tiktok-1',
      'tiktok-1',
      'tiktok-2',
      'x-1',
      'foreign',
      null,
    ]);

    // No `force`: an answer from the last five minutes is used again.
    expect(asked).toEqual([
      { credentialId: 'tiktok-1', organizationId: 'org-1' },
      { credentialId: 'tiktok-2', organizationId: 'org-1' },
    ]);
  });

  it('lets the booking go on when TikTok fails', async () => {
    const { service, warnings } = createHarness(async () => {
      throw new Error('TikTok is down');
    });

    await service.refreshForBooking('org-1', ['tiktok-1']);

    expect(warnings).toEqual([
      {
        credentialId: 'tiktok-1',
        error: 'TikTok is down',
        organizationId: 'org-1',
      },
    ]);
  });

  it('stops waiting for a TikTok that never answers', async () => {
    vi.useFakeTimers();
    const { service, warnings } = createHarness(() => new Promise(() => {}));

    const booking = service.refreshForBooking('org-1', ['tiktok-1']);
    await vi.advanceTimersByTimeAsync(10_000);
    await booking;

    expect(warnings).toMatchObject([
      { error: 'TikTok did not answer in time' },
    ]);
  });
});
