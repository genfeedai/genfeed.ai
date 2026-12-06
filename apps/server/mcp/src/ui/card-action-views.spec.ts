import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import { buildCardView } from '@mcp/ui/card-data';
import { describe, expect, it } from 'vitest';

const project: AgentUiAction = {
  app: 'clipper',
  ctas: [],
  facts: ['2 clips', '0:42'],
  id: 'studio-project-clipper-p1',
  openHref: '/clipper/p1',
  previewAspect: 'portrait',
  previews: [
    { caption: 'Hook', durationSeconds: 21, id: 'a' },
    {
      caption: 'Payoff',
      durationSeconds: 21,
      id: 'b',
      media: { ingredientId: 'ing-1', kind: 'video' },
    },
  ],
  projectId: 'p1',
  projectState: 'running',
  progress: 40,
  title: 'Launch clips',
  type: 'studio_project_card',
};

describe('cards the app already builds, shown over MCP', () => {
  it('shows a clip project with its previews and the link that opens it', () => {
    const view = buildCardView('run_clipper', { projectId: 'p1' }, [project]);

    expect(view?.title).toBe('Project');
    expect(view?.cards).toHaveLength(1);
    const [card] = view?.cards ?? [];
    expect(card).toMatchObject({
      id: 'studio-project-clipper-p1',
      linkLabel: 'Open in Clipper',
      status: 'Running',
      title: 'Launch clips',
      url: 'https://app.genfeed.ai/clipper/p1',
    });
    expect(card.facts).toEqual([
      { label: 'Contains', value: '2 clips · 0:42' },
      { label: 'Progress', value: '40%' },
      {
        items: [
          { label: 'Hook · 21s' },
          { label: 'Payoff · 21s', status: 'completed' },
        ],
        label: 'Clips',
        value: '2',
      },
    ]);
  });

  it('shows no card for a storyboard call the app shows no card for', () => {
    expect(buildCardView('storyboard_video', { quote: 1 }, [])).toBeUndefined();
  });

  it('shows the analytics snapshot with its figures and changes', () => {
    const view = buildCardView('get_analytics', {}, [
      {
        ctas: [{ href: '/analytics/overview', label: 'Open analytics' }],
        id: 'analytics-snapshot:org:30d',
        metrics: {
          items: [
            { change: 12.5, label: 'Views', value: 12000 },
            { change: -3, label: 'Posts', value: 9 },
            { decimals: 1, label: 'Avg engagement', suffix: '%', value: 4.26 },
          ],
        },
        title: 'Analytics summary (30d)',
        type: 'analytics_snapshot_card',
      },
    ]);

    const [card] = view?.cards ?? [];
    expect(card.title).toBe('Analytics summary (30d)');
    expect(card.metrics).toEqual([
      {
        isPrimary: true,
        label: 'Views',
        trend: { direction: 'up', label: '12.5%' },
        value: '12,000',
      },
      {
        isPrimary: false,
        label: 'Posts',
        trend: { direction: 'down', label: '3%' },
        value: '9',
      },
      { isPrimary: false, label: 'Avg engagement', value: '4.3%' },
    ]);
    expect(card.url).toBe('https://app.genfeed.ai/analytics/overview');
  });

  it('shows the trends summary with its lines and link', () => {
    const view = buildCardView('get_trends', { count: 2 }, [
      {
        id: 'trends-all-1',
        outcomeBullets: ['Hooks · score 90', 'Duets · score 70'],
        primaryCta: { href: '/discovery/trends', label: 'Open trends' },
        status: 'completed',
        summaryText: 'Loaded 2 trends from the cached corpus.',
        title: 'Trends loaded',
        type: 'completion_summary_card',
      },
    ]);

    expect(view?.title).toBe('Trends');
    expect(view?.cards[0]).toMatchObject({
      description:
        'Loaded 2 trends from the cached corpus.\n• Hooks · score 90\n• Duets · score 70',
      linkLabel: 'Open trends',
      url: 'https://app.genfeed.ai/discovery/trends',
    });
  });

  it('shows the connect card with the authorization link, not a relative path', () => {
    const view = buildCardView('initiate_oauth_connect', {}, [
      {
        ctas: [
          {
            href: 'https://www.instagram.com/oauth/authorize?state=abc',
            label: 'Connect instagram',
          },
        ],
        id: 'oauth-instagram',
        platform: 'instagram',
        title: 'Connect Instagram',
        type: 'oauth_connect_card',
      },
    ]);

    expect(view?.cards[0]).toMatchObject({
      linkLabel: 'Connect instagram',
      platform: 'instagram',
      url: 'https://www.instagram.com/oauth/authorize?state=abc',
    });
  });

  it('offers several platforms on one connect card', () => {
    const view = buildCardView('connect_social_account', {}, [
      {
        id: 'oauth-all',
        platforms: ['instagram', 'tiktok'],
        title: 'Connect an account',
        type: 'oauth_connect_card',
      },
    ]);

    expect(view?.cards[0].facts?.[0]).toMatchObject({
      items: [
        { label: 'Instagram', platform: 'instagram' },
        { label: 'TikTok', platform: 'tiktok' },
      ],
      label: 'Channels',
    });
  });

  it('drops a link that is not http or https', () => {
    const view = buildCardView('get_trends', {}, [
      {
        id: 'x',
        primaryCta: { href: 'javascript:alert(1)', label: 'Open' },
        summaryText: 'Loaded',
        title: 'Trends loaded',
        type: 'completion_summary_card',
      },
    ]);

    expect(view?.cards[0].url).toBeUndefined();
  });

  it('shows a workflow run with its status and the workflow it belongs to', () => {
    const view = buildCardView('execute_workflow', {
      id: 'run-1',
      status: 'RUNNING',
      workflowId: 'wf-1',
    });

    expect(view?.cards[0]).toMatchObject({
      id: 'run-1',
      linkLabel: 'Open workflow',
      status: 'Running',
      title: 'Workflow run',
      url: 'https://app.genfeed.ai/automation/workflows/wf-1',
    });
  });

  it('reads a finished run from the run record', () => {
    const view = buildCardView('get_workflow_run', {
      completedAt: '2026-12-06T10:00:00.000Z',
      durationMs: 12_400,
      error: 'Node 3 failed',
      id: 'run-2',
      status: 'failed',
      trigger: 'manual',
      workflowId: 'wf-2',
    });

    const [card] = view?.cards ?? [];
    expect(card).toMatchObject({
      date: '2026-12-06T10:00:00.000Z',
      description: 'Node 3 failed',
      status: 'Failed',
    });
    expect(card.facts).toContainEqual({ label: 'Took', value: '12s' });
  });
});
