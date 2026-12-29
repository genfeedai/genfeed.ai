import { AgentPostTimeSuggestionService } from '@api/services/agent-orchestrator/tools/agent-post-time-suggestion.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Monday
const NOW = new Date('2026-08-24T08:00:00.000Z');

describe('AgentPostTimeSuggestionService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function createService(
    accounts: Record<
      string,
      {
        occupiedInstants?: Date[];
        preferredTimes?: Array<{ hour: number; minute: number }>;
        recommendation?: {
          basis: 'default' | 'learned';
          eligibleCount: number;
          windows: Array<{ startHour: number; weekday: number | null }>;
        };
        timezone?: string | null;
      }
    >,
  ) {
    return new AgentPostTimeSuggestionService(
      {
        getSchedulingContext: async (_org: string, credentialId: string) => ({
          occupiedInstants: accounts[credentialId]?.occupiedInstants ?? [],
          preferredTimes: accounts[credentialId]?.preferredTimes ?? [],
          timezone: accounts[credentialId]?.timezone ?? null,
        }),
      } as never,
      {
        getOptimalTime: async (input: { credentialId: string }) =>
          accounts[input.credentialId]?.recommendation ?? {
            basis: 'default',
            eligibleCount: 0,
            windows: [{ startHour: 12, weekday: null }],
          },
      } as never,
    );
  }

  const instagram = { credentialId: 'ig', platform: 'instagram' };
  const linkedin = { credentialId: 'li', platform: 'linkedin' };

  it('uses the next free saved posting time first', async () => {
    const service = createService({
      ig: {
        occupiedInstants: [new Date('2026-08-24T09:00:00.000Z')],
        preferredTimes: [
          { hour: 9, minute: 0 },
          { hour: 18, minute: 0 },
        ],
      },
    });

    await expect(
      service.suggest({ channels: [instagram], organizationId: 'org-1' }),
    ).resolves.toEqual({
      basis: 'account_times',
      platform: 'instagram',
      scheduledAt: '2026-08-24T18:00:00.000Z',
      timezone: 'UTC',
    });
  });

  it("prefers a channel's measured time over a common one", async () => {
    const service = createService({
      ig: {},
      li: {
        recommendation: {
          basis: 'learned',
          eligibleCount: 24,
          windows: [
            { startHour: 10, weekday: 2 },
            { startHour: 9, weekday: 0 },
          ],
        },
      },
    });

    await expect(
      service.suggest({
        channels: [instagram, linkedin],
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      basis: 'learned',
      platform: 'linkedin',
      postCount: 24,
      scheduledAt: '2026-08-26T10:00:00.000Z',
      timezone: 'UTC',
    });
  });

  it('says a common time is only a default, in the timezone given', async () => {
    const service = createService({ ig: {} });

    await expect(
      service.suggest({
        channels: [instagram],
        organizationId: 'org-1',
        timezone: 'Europe/Paris',
      }),
    ).resolves.toEqual({
      basis: 'default',
      platform: 'instagram',
      scheduledAt: '2026-08-24T10:00:00.000Z',
      timezone: 'Europe/Paris',
    });
  });

  it('leaves time to review before the first slot', async () => {
    const service = createService({
      ig: { preferredTimes: [{ hour: 8, minute: 15 }] },
    });

    await expect(
      service.suggest({ channels: [instagram], organizationId: 'org-1' }),
    ).resolves.toMatchObject({ scheduledAt: '2026-08-25T08:15:00.000Z' });
  });

  it('suggests nothing without a channel', async () => {
    await expect(
      createService({}).suggest({ channels: [], organizationId: 'org-1' }),
    ).resolves.toBeUndefined();
  });
});
