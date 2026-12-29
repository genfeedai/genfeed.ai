import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiRequest, reply, resource, serveApi } from '../support/fake-api';
import { runGf, saveProfile } from '../support/run-gf';

const terminal = vi.hoisted(() => ({ answer: true, questions: [] as string[] }));

vi.mock('@inquirer/prompts', () => ({
  confirm: async ({ message }: { message: string }) => {
    terminal.questions.push(message);
    return terminal.answer;
  },
}));

const learned = {
  basis: 'learned',
  eligibleCount: 24,
  method: 'median-by-slot',
  metric: 'engagementRate',
  platform: 'twitter',
  reasoning: ['Ranked by median engagement rate per 3-hour slot.'],
  spanDays: 84,
  timezone: 'Europe/Malta',
  windows: [
    { endHour: 21, median: 0.0345, sampleCount: 12, startHour: 18, weekday: 3 },
    { endHour: 15, median: 0.021, sampleCount: 12, startHour: 12, weekday: 0 },
  ],
};

describe('gf schedule', () => {
  let recommendation: object;
  let release: {
    id: string;
    scheduledAt: string;
    status: string;
    targets: { id: string }[];
    timezone: string;
    title: string;
  };
  let requests: ApiRequest[];

  beforeEach(async () => {
    terminal.answer = true;
    terminal.questions = [];
    recommendation = learned;
    release = {
      id: 'release-1',
      scheduledAt: '2026-08-01T10:00:00.000Z',
      status: 'scheduled',
      targets: [{ id: 'target-1' }],
      timezone: 'Europe/Malta',
      title: 'Launch',
    };
    await saveProfile({});
    ({ requests } = serveApi(({ body, method, path }) => {
      if (path === '/schedules/optimal' && method === 'POST') return reply(recommendation);
      if (path !== '/post-groups/release-1') return undefined;
      const change = (body ?? {}) as { action?: string; scheduledDate?: string };
      if (change.action === 'cancel') release.status = 'cancelled';
      if (change.scheduledDate) release.scheduledAt = change.scheduledDate;
      return reply({ data: resource('post-group', release) });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shows the status of a release', async () => {
    const { stdout } = await runGf('schedule', 'status', 'release-1');

    expect(stdout).toMatch(/Title.*Launch/);
    expect(stdout).toMatch(/Status.*scheduled/);
    expect(stdout).toMatch(/Targets.*1/);
    expect(JSON.parse((await runGf('schedule', 'status', 'release-1', '--json')).stdout)).toEqual(
      release
    );
  });

  it('exits with the reason when the release does not exist', async () => {
    const run = await runGf('schedule', 'status', 'release-9', '--json');

    expect(run).toMatchObject({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain('Not found');
  });

  it('cancels after the person confirms', async () => {
    const { stdout } = await runGf('schedule', 'cancel', 'release-1');

    expect(terminal.questions).toEqual(['Cancel scheduled release release-1?']);
    expect(release.status).toBe('cancelled');
    expect(stdout).toMatch(/Status.*cancelled/);
  });

  it('leaves the release scheduled when the person declines', async () => {
    terminal.answer = false;

    const { stdout } = await runGf('schedule', 'cancel', 'release-1');

    expect(release.status).toBe('scheduled');
    expect(stdout).toContain('Cancellation aborted');
  });

  it('cancels without a question with --force', async () => {
    const { stdout } = await runGf('schedule', 'cancel', 'release-1', '--force', '--json');

    expect(terminal.questions).toEqual([]);
    expect(release.status).toBe('cancelled');
    expect(JSON.parse(stdout)).toMatchObject({ id: 'release-1', status: 'cancelled' });
  });

  it('moves a release to the date typed', async () => {
    const date = '2026-09-01T10:00:00.000Z';
    const { stdout } = await runGf(
      ...['schedule', 'reschedule', 'release-1', '--scheduled-at', date, '--json']
    );

    expect(release).toMatchObject({ scheduledAt: date, status: 'scheduled' });
    expect(JSON.parse(stdout)).toMatchObject({ id: 'release-1', scheduledAt: date });
  });

  it('exits with the reason when the release to move does not exist', async () => {
    const run = await runGf(
      ...['schedule', 'reschedule', 'release-9', '--scheduled-at', '2026-09-01T10:00:00.000Z']
    );

    expect(run).toMatchObject({ exitCode: 1, stdout: '' });
    expect(run.stderr).toContain('Not found');
  });

  describe('optimal', () => {
    const optimal = ['schedule', 'optimal', '--platform', 'twitter'];

    it('prints learned windows with their weekday, median and sample count', async () => {
      const { stdout } = await runGf(...optimal, '--timezone', 'Europe/Malta');

      expect(requests[0].body).toEqual({ platform: 'twitter', timezone: 'Europe/Malta' });
      expect(stdout).toContain('Learned from your posts for twitter (Europe/Malta)');
      expect(stdout).toContain('Thu       18:00-21:00  median 0.0345 from 12 posts');
      expect(stdout).toContain('Mon       12:00-15:00  median 0.0210 from 12 posts');
      expect(stdout).toContain('Ranked by median engagement rate');
    });

    it('labels default times as defaults and omits the sample columns', async () => {
      recommendation = {
        ...learned,
        basis: 'default',
        method: 'platform-default',
        reasoning: ['Default times for twitter, not learned from your posts.'],
        windows: [{ endHour: 10, median: null, sampleCount: null, startHour: 8, weekday: null }],
      };

      const { stdout } = await runGf(...optimal);

      expect(requests[0].body).toEqual({ platform: 'twitter' });
      expect(stdout).toContain('Default times for twitter');
      expect(stdout).toContain('  Every day 08:00-10:00\n');
      expect(stdout).toContain('not learned from your posts');
    });

    it('prints the recommendation as JSON', async () => {
      expect(JSON.parse((await runGf(...optimal, '--json')).stdout)).toEqual(learned);
    });
  });
});
