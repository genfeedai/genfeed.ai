import { AgentRunFrequency } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  getAgentRunIntervalMinutes,
  projectCronOccurrences,
  projectIntervalOccurrences,
} from './schedule-occurrences.helper';

const iso = (dates: Date[]) => dates.map((date) => date.toISOString());
const between = (from: string, to: string, limit = 100) => ({
  from: new Date(from),
  limit,
  to: new Date(to),
});

describe('projectCronOccurrences', () => {
  it('includes the start of the window and excludes its end', () => {
    expect(
      iso(
        projectCronOccurrences(
          '0 9 * * *',
          'UTC',
          between('2026-12-14T09:00:00Z', '2026-12-16T09:00:00Z'),
        ),
      ),
    ).toEqual(['2026-12-14T09:00:00.000Z', '2026-12-15T09:00:00.000Z']);
  });

  it('keeps the local hour across both clock changes', () => {
    expect(
      iso(
        projectCronOccurrences(
          '0 9 * * *',
          'Europe/Paris',
          between('2026-03-28T00:00:00Z', '2026-03-30T00:00:00Z'),
        ),
      ),
    ).toEqual(['2026-03-28T08:00:00.000Z', '2026-03-29T07:00:00.000Z']);
    expect(
      iso(
        projectCronOccurrences(
          '0 9 * * *',
          'Europe/Paris',
          between('2026-10-24T00:00:00Z', '2026-10-26T00:00:00Z'),
        ),
      ),
    ).toEqual(['2026-10-24T07:00:00.000Z', '2026-10-25T08:00:00.000Z']);
  });

  it('stops at the limit', () => {
    expect(
      projectCronOccurrences(
        '* * * * *',
        'UTC',
        between('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z', 5),
      ),
    ).toHaveLength(5);
  });

  it.each([
    ['an unreadable expression', 'every day', 'UTC'],
    ['an unknown timezone', '0 9 * * *', 'Mars/Olympus'],
    ['a date that never comes', '0 0 31 2 *', 'UTC'],
  ])('projects nothing for %s', (_name, cron, timezone) => {
    expect(
      projectCronOccurrences(
        cron,
        timezone,
        between('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'),
      ),
    ).toEqual([]);
  });
});

describe('projectIntervalOccurrences', () => {
  it('steps from the stored next run and never earlier', () => {
    expect(
      iso(
        projectIntervalOccurrences(
          new Date('2026-12-15T10:30:00Z'),
          getAgentRunIntervalMinutes(AgentRunFrequency.TWICE_DAILY),
          between('2026-12-14T00:00:00Z', '2026-12-16T12:00:00Z'),
        ),
      ),
    ).toEqual([
      '2026-12-15T10:30:00.000Z',
      '2026-12-15T22:30:00.000Z',
      '2026-12-16T10:30:00.000Z',
    ]);
  });

  it('keeps the phase when the window starts weeks later', () => {
    expect(
      iso(
        projectIntervalOccurrences(
          new Date('2026-12-01T10:30:00Z'),
          getAgentRunIntervalMinutes(AgentRunFrequency.DAILY),
          between('2026-12-20T10:30:00Z', '2026-12-21T11:00:00Z'),
        ),
      ),
    ).toEqual(['2026-12-20T10:30:00.000Z', '2026-12-21T10:30:00.000Z']);
  });

  it('projects nothing from an unreadable next run', () => {
    expect(
      projectIntervalOccurrences(
        new Date('nope'),
        60,
        between('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'),
      ),
    ).toEqual([]);
  });
});
