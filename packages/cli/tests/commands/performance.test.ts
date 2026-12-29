import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiRequest, reply, resource, serveApi } from '../support/fake-api';
import { runGf, saveProfile } from '../support/run-gf';

const post = {
  comments: 0,
  description: '',
  engagementRate: 4.2,
  likes: 34,
  platform: 'twitter',
  postId: 'post-1',
  saves: 0,
  shares: 5,
  title: 'Post one',
  views: 1200,
};
const weekly = {
  avgEngagementByContentType: [],
  avgEngagementByPlatform: [{ avgEngagementRate: 3.1, platform: 'linkedin', totalPosts: 7 }],
  bestPostingTimes: [{ avgEngagementRate: 6, hour: 9, postCount: 3 }],
  topHooks: ['Nobody tells you this'],
  topPerformers: [post],
  weekOverWeekTrend: {
    currentEngagement: 3.6,
    direction: 'up',
    percentageChange: 12.5,
    previousEngagement: 3.2,
  },
  worstPerformers: [{ ...post, engagementRate: 0.1, postId: 'post-2', title: '' }],
};
const prompt = {
  avgEngagementRate: 5.5,
  promptSnippet: `Behind the scenes of ${'x'.repeat(60)}`,
  totalPosts: 4,
  totalViews: 900,
};

describe('gf performance', () => {
  let requests: ApiRequest[];
  let posts: unknown[];
  let prompts: unknown[];

  beforeEach(async () => {
    posts = [post];
    prompts = [prompt];
    await saveProfile({ activeBrand: 'brand-active' });
    // Like the real endpoints, a request without a brand is refused.
    ({ requests } = serveApi(({ path, query }) => {
      if (!query.brandId) return reply({ message: 'brandId is required' }, { status: 400 });
      if (path === '/content-performance/summary/weekly') {
        return reply({ data: resource('weekly-summary', { id: query.brandId, ...weekly }) });
      }
      if (path === '/content-performance/summary/top-performers') return reply(posts);
      if (path === '/content-performance/summary/prompt-performance') return reply(prompts);
      return undefined;
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each(['weekly', 'top', 'prompts'])(
    '%s stops before asking the API when no brand is chosen',
    async (command) => {
      await saveProfile({});

      const run = await runGf('performance', command, '--json');

      expect(run).toMatchObject({ exitCode: 1, stdout: '' });
      expect(run.stderr).toContain('No brand selected');
      expect(run.stderr).toContain('gf brand use');
      expect(requests).toEqual([]);
    }
  );

  it.each(['weekly', 'top', 'prompts'])(
    '%s prefers --brand over the chosen one',
    async (command) => {
      await runGf('performance', command, '--json');
      await runGf('performance', command, '--brand', 'brand-flag', '--json');

      expect(requests.map(({ query }) => query.brandId)).toEqual(['brand-active', 'brand-flag']);
    }
  );

  it('weekly asks for the period and the number of posts typed', async () => {
    const period = ['--start', '2026-01-01', '--end', '2026-01-07'];
    await runGf('performance', 'weekly', '--top', '12', '--worst', '8', ...period);

    expect(requests[0].query).toEqual({
      brandId: 'brand-active',
      endDate: '2026-01-07',
      startDate: '2026-01-01',
      topN: '12',
      worstN: '8',
    });
  });

  it('weekly prints the trend, the posts, the platforms, the hours and the hooks', async () => {
    const { stdout } = await runGf('performance', 'weekly');

    expect(stdout).toMatch(/Trend.*up 12\.50%/);
    expect(stdout).toMatch(/Avg Engagement Rate.*3\.60%/);
    expect(stdout).toMatch(/Previous Week.*3\.20%/);
    expect(stdout).toMatch(/Top Performers:\s+Post one 4\.20%/);
    expect(stdout).toContain('twitter | 1200 views | 34 likes | 5 shares');
    expect(stdout).toMatch(/Needs Improvement:\s+post-2 0\.10%/);
    expect(stdout).toContain('linkedin 3.10% (7 posts)');
    expect(stdout).toContain('09:00 6.00% (3 posts)');
    expect(stdout).toContain('Nobody tells you this');
  });

  it('top asks for the limit and prints a ranking', async () => {
    const { stdout } = await runGf('performance', 'top', '--limit', '3', '--start', '2026-01-01');

    expect(requests[0].query).toEqual({
      brandId: 'brand-active',
      limit: '3',
      startDate: '2026-01-01',
    });
    expect(stdout).toContain('1. Post one 4.20%');
  });

  it('prompts asks for the period and shortens long prompts', async () => {
    const period = ['--start', '2026-01-01', '--end', '2026-01-07'];
    const { stdout } = await runGf('performance', 'prompts', ...period);

    expect(requests[0].query).toEqual({
      brandId: 'brand-active',
      endDate: '2026-01-07',
      startDate: '2026-01-01',
    });
    expect(stdout).toContain(`${prompt.promptSnippet.slice(0, 60)}...\n`);
    expect(stdout).toContain('4 posts | 900 views | avg engagement: 5.50%');
  });

  it('prints what the API returned as JSON', async () => {
    expect(JSON.parse((await runGf('performance', 'weekly', '--json')).stdout)).toMatchObject(
      weekly
    );
    expect(JSON.parse((await runGf('performance', 'top', '--json')).stdout)).toEqual(posts);
    expect(JSON.parse((await runGf('performance', 'prompts', '--json')).stdout)).toEqual(prompts);
  });

  it('says so when there is nothing to show', async () => {
    posts = [];
    prompts = [];

    expect((await runGf('performance', 'top')).stdout).toContain('No performance data');
    expect((await runGf('performance', 'prompts')).stdout).toContain('No prompt performance data');
  });
});
