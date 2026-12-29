import type {
  AgentUiAction,
  AgentUiActionOf,
} from '@genfeedai/contracts/interfaces';
import { takeCardActions, withCardActions } from '@mcp/ui/card-action-views';
import { buildCardView } from '@mcp/ui/card-data';
import { toolDataText } from '@mcp/ui/card-text';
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

  it.each([
    'cancel_visual_code_project',
    'export_visual_code_project',
    'generate_visual_code',
    'get_visual_code_project',
    'retry_visual_code_project',
    'revise_visual_code_project',
  ])('shows the Motion project the API built for %s', (name) => {
    const { actions } = takeCardActions(
      withCardActions({ content: [] }, name, [
        {
          app: 'motion',
          ctas: [],
          facts: ['Revision 2', '0:12'],
          id: 'studio-project-motion-m1',
          openHref: '/motion/m1',
          progress: 35,
          projectId: 'm1',
          projectState: 'running',
          title: 'Launch teaser',
          type: 'studio_project_card',
        },
      ]),
    );
    const view = buildCardView(name, { id: 'm1', revisions: [] }, actions);

    expect(view?.cards).toHaveLength(1);
    expect(view?.cards[0]).toMatchObject({
      facts: [
        { label: 'Contains', value: 'Revision 2 · 0:12' },
        { label: 'Progress', value: '35%' },
      ],
      linkLabel: 'Open in Motion',
      status: 'Running',
      title: 'Launch teaser',
    });
  });

  it('shows the result of a storyboard call the app shows no card for', () => {
    expect(
      buildCardView('storyboard_video', { quote: 1 }, [])?.cards[0],
    ).toMatchObject({
      facts: [{ label: 'Quote', value: '1' }],
      title: 'Storyboard video',
    });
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

  describe('a list of posts', () => {
    const list = (
      overrides: Partial<Extract<AgentUiAction, { type: 'post_list_card' }>>,
    ): AgentUiAction => ({
      id: 'trends-all-1',
      posts: [],
      title: 'Trends in AI',
      type: 'post_list_card',
      ...overrides,
    });
    const post = {
      id: 'out-1',
      platform: 'twitter',
      source: 'outlier' as const,
      title: 'How we dial in a new roast',
    };

    it('leads with the posts, then the topics and openings', () => {
      const view = buildCardView('get_trends', { count: 1 }, [
        list({
          description: 'Posts that did far better than usual.',
          openings: [
            { creatorCount: 3, formula: 'How do you [task]?', multiple: 5.4 },
          ],
          posts: [
            {
              ...post,
              author: { handle: 'maya_builds' },
              likes: 4200,
              multiple: 79,
              shares: 902,
              url: 'https://x.com/maya_builds/status/1',
              views: 376_100,
            },
          ],
          primaryCta: { href: '/discovery/trends', label: 'Open trends' },
          topics: [{ label: 'Agent skills', platform: 'tiktok' }],
        }),
      ]);

      const [card] = view?.cards ?? [];
      expect(view?.cards).toHaveLength(1);
      expect(card).toMatchObject({
        description: 'Posts that did far better than usual.',
        linkLabel: 'Open trends',
        posts: [
          {
            account: { handle: 'maya_builds', platform: 'twitter' },
            linkLabel: 'Open the post by maya_builds on X',
            multiple: { tone: 'success', value: '79x' },
            stats: [
              { label: 'views', tone: 'info', value: '376.1k' },
              { label: 'likes', value: '4.2k' },
              { label: 'reposts', value: '902' },
            ],
            url: 'https://x.com/maya_builds/status/1',
          },
        ],
        title: 'Trends in AI',
        url: 'https://app.genfeed.ai/discovery/trends',
      });
      expect(card.facts).toEqual([
        expect.objectContaining({
          items: [{ label: 'Agent skills' }],
          label: 'Topics now',
        }),
        {
          label: 'Openings that work',
          value: 'How do you [task]? (3 creators, 5.4x their usual views)',
        },
      ]);
    });

    it.each([
      [undefined, 31_200, ['31.2k impressions']],
      [0, 31_200, ['31.2k impressions']],
      [900, 31_200, ['900 views']],
      [0, undefined, ['0 views']],
      [undefined, undefined, []],
    ])(
      'names the reach of views %s and impressions %s',
      (views, impressions, shown) => {
        const [card] =
          buildCardView('analyze_performance', {}, [
            list({ posts: [{ ...post, impressions, views }] }),
          ])?.cards ?? [];

        expect(
          card.posts?.[0].stats.map(({ label, value }) => `${value} ${label}`),
        ).toEqual(shown);
      },
    );

    it('colours a number only from the limits the app uses', () => {
      const [card] =
        buildCardView('get_trends', {}, [
          list({
            posts: [
              { ...post, multiple: 2.9, views: 99_000 },
              { ...post, id: 'b', multiple: 3, views: 100_000 },
              { ...post, id: 'c', multiple: 10, views: 1_000_000 },
            ],
          }),
        ])?.cards ?? [];

      expect(
        card.posts?.map((row) => [row.multiple?.tone, row.stats[0].tone]),
      ).toEqual([
        [undefined, undefined],
        ['info', 'info'],
        ['success', 'success'],
      ]);
    });

    it('ignores fields it does not know, in the data and on a post', () => {
      const posts = [{ ...post, views: 12 }];
      const plain = buildCardView('get_trends', { outliers: [] }, [
        list({ posts }),
      ]);
      const extended = buildCardView(
        'get_trends',
        {
          formats: [{ guess: 'talking_head', status: 'not_analysed' }],
          formatsNote: 'raw_note',
          outliers: [{ breakdown: { hook: 'raw_hook' } }],
        },
        [
          list({
            posts: posts.map((item) => ({
              ...item,
              breakdown: { hook: 'raw_hook' },
            })),
          }),
        ],
      );

      expect(extended).toEqual(plain);
    });

    it('says what is missing when there is no post', () => {
      const [card] =
        buildCardView('get_trends', {}, [
          list({ description: 'Posts', emptyText: 'No post to show yet.' }),
        ])?.cards ?? [];

      expect(card).toMatchObject({
        description: 'No post to show yet.',
        posts: [],
      });
    });
  });

  it('lists the stories a summary found, each with its own link', () => {
    const [card] =
      buildCardView('get_news', {}, [
        {
          id: 'news-1',
          items: [
            {
              date: '2026-12-26T10:00:00Z',
              details: ['Coffee Weekly'],
              href: 'https://news.example/1',
              id: 's1',
              title: 'A roaster opens its recipe book',
            },
            { href: 'javascript:alert(1)', id: 's2', title: 'Unsafe' },
          ],
          summaryText: '2 stories.',
          title: 'News for North Peak',
          type: 'completion_summary_card',
        },
      ])?.cards ?? [];

    expect(card.description).toBe('2 stories.');
    expect(card.posts).toMatchObject([
      {
        details: ['Coffee Weekly'],
        text: 'A roaster opens its recipe book',
        url: 'https://news.example/1',
      },
      { text: 'Unsafe' },
    ]);
    expect(card.posts?.[1].url).toBeUndefined();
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

  describe('what worked', () => {
    const whatWorked: AgentUiActionOf<'what_worked_card'> = {
      id: 'what-worked-1',
      items: [
        {
          averageWatchSeconds: 11,
          author: { handle: 'glow', name: 'Glow Studio' },
          id: 'post-1',
          likes: 0,
          media: {
            ingredientId: 'ing-1',
            kind: 'video',
            url: 'https://cdn.genfeed.ai/reel.mp4',
          },
          platform: 'instagram',
          postedAt: '2026-11-20T10:00:00.000Z',
          saves: 1200,
          source: 'own',
          title: 'Three-step skincare reel',
          url: 'https://www.instagram.com/reel/abc',
          views: 48_200,
        },
        {
          comments: 320,
          coverUrl: 'https://p16-sign.tiktokcdn.com/cover.jpeg',
          id: 'out-7',
          likes: 61_000,
          multiple: 8.4,
          platform: 'tiktok',
          source: 'outlier',
          title: 'Morning routine in 15 seconds',
          views: 910_000,
        },
      ],
      periodDays: 30,
      title: 'What worked',
      type: 'what_worked_card',
    };

    it('lists every post in one card, each with its numbers and buttons', () => {
      const view = buildCardView('get_what_worked', {}, [whatWorked]);

      expect(view?.title).toBe('What worked');
      expect(view?.cards).toHaveLength(1);
      const [own, outlier] = view?.cards[0].posts ?? [];
      expect(own).toMatchObject({
        account: {
          handle: 'glow',
          name: 'Glow Studio',
          platform: 'instagram',
        },
        cover: { kind: 'video', url: 'https://cdn.genfeed.ai/reel.mp4' },
        group: 'Your best posts, last 30 days',
        linkLabel: 'Open the post by Glow Studio on Instagram',
        text: 'Three-step skincare reel',
        url: 'https://www.instagram.com/reel/abc',
      });
      expect(own.actions).toEqual([
        {
          isIndependent: true,
          kind: 'follow_up',
          label: 'Use as reference',
          prompt: expect.stringContaining('my post post-1'),
        },
        {
          isIndependent: true,
          kind: 'follow_up',
          label: 'Analyze',
          prompt: expect.stringContaining('my post post-1'),
        },
      ]);
      expect(own.multiple).toBeUndefined();
      expect(outlier.group).toBe('Other creators, far above their usual views');
      expect(outlier.multiple).toEqual({ tone: 'info', value: '8.4x' });
      // An outlier shows the platform's cover picture, linked and not copied.
      expect(outlier.cover).toEqual({
        kind: 'image',
        url: 'https://p16-sign.tiktokcdn.com/cover.jpeg',
      });
      expect(outlier.actions?.[0]).toMatchObject({
        prompt: expect.stringContaining('the outlier post out-7'),
      });
    });

    it('names whose posts they are in the text version too', () => {
      const [own, outlier] = whatWorked.items;
      const lines = toolDataText({}, 'get_what_worked', {
        actions: [
          { ...whatWorked, items: [own, { ...own, id: 'post-2' }, outlier] },
        ],
      }).split('\n');

      const ownHeading = lines.indexOf('Your best posts, last 30 days:');
      const others = lines.indexOf(
        'Other creators, far above their usual views:',
      );
      expect(lines[ownHeading + 1]).toContain(own.title);
      expect(lines[others + 1]).toContain(outlier.title);
      expect(ownHeading).toBeLessThan(others);
      expect(
        lines.filter((line) => line.startsWith('Your best posts')),
      ).toHaveLength(1);
    });

    it('keeps the read behind the list, so its links can be signed again', () => {
      const input = { brandId: 'brand-1', format: 'video', periodDays: 30 };
      const view = buildCardView('get_what_worked', {}, [whatWorked], {
        ...input,
        organization: 'org-b',
      });

      expect(view?.cards[0].reread).toEqual({ action: 'worked', input });
    });

    it('shows a real zero and leaves out a count the platform did not report', () => {
      const [own, outlier] =
        buildCardView('get_what_worked', {}, [whatWorked])?.cards[0].posts ??
        [];
      const shown = (post: typeof own) =>
        post.stats.map(({ label, value }) => `${value} ${label}`);

      expect(shown(own)).toEqual([
        '48.2k views',
        '0 likes',
        '1.2k saves',
        '11s average watch',
      ]);
      expect(shown(outlier)).toEqual([
        '910.0k views',
        '61.0k likes',
        '320 comments',
      ]);
    });

    it('never puts a caption into the prompt a button sends', () => {
      const view = buildCardView('get_what_worked', {}, [whatWorked]);

      const posts = view?.cards[0].posts ?? [];
      expect(posts).toHaveLength(2);
      for (const post of posts) {
        for (const action of post.actions ?? []) {
          expect(JSON.stringify(action)).not.toContain('skincare');
          expect(JSON.stringify(action)).not.toContain('Morning routine');
        }
      }
    });

    it('says there is nothing to learn from and offers to carry on', () => {
      const view = buildCardView('get_what_worked', {}, [
        { ...whatWorked, items: [] } as AgentUiAction,
      ]);

      expect(view?.cards).toHaveLength(1);
      expect(view?.cards[0]).toMatchObject({
        actions: [
          {
            kind: 'follow_up',
            label: 'Continue without a reference',
            prompt: expect.stringContaining('without a reference'),
          },
        ],
        title: 'Nothing to learn from yet',
      });
    });
  });
  describe('brief and versions', () => {
    const brief: AgentUiAction = {
      brandRules: ['Open on the product', 'Pacing: fast'],
      briefId: 'brief_ab12',
      format: 'video',
      hook: 'Stop scrolling',
      id: 'brief-brief_ab12',
      kitRevision: 7,
      lengthSeconds: 8,
      reference: { id: 'post_9', source: 'own' },
      scenes: [
        { durationSeconds: 3, id: 'scene-1', title: 'Open' },
        { durationSeconds: 5, id: 'scene-2', title: 'Show' },
      ],
      title: 'Brief',
      type: 'brief_card',
      versionCount: 3,
    };

    it('shows the brief as a prompt bar with its quiet buttons and no price', () => {
      const view = buildCardView('propose_brief', {}, [brief]);

      expect(view?.title).toBe('Brief');
      const card = view?.cards[0];
      expect(card?.composer).toMatchObject({
        briefId: 'brief_ab12',
        context: 'Hook: Stop scrolling · 2 scenes · Brand kit revision 7',
        format: 'video',
        lengthSeconds: 8,
        models: [],
        prompt: 'Open (3s)\nShow (5s)',
        versionCount: 3,
      });
      expect(card?.actions?.map((action) => action.label)).toEqual([
        'Plan the shots',
        'Edit brief',
      ]);
      expect(card?.facts?.map((fact) => fact.label)).not.toEqual(
        expect.arrayContaining(['Hook', 'Scene 1', 'Brand kit']),
      );
      expect(JSON.stringify(card)).not.toMatch(/credit|price/i);
    });

    it('keeps the buttons for a brief the bar cannot send', () => {
      const card = buildCardView('propose_brief', {}, [
        { ...brief, briefId: 'not a safe id' },
      ])?.cards[0];
      expect(card?.composer).toBeUndefined();
      expect(card?.facts).toContainEqual({
        label: 'Hook',
        value: 'Stop scrolling',
      });
    });

    it('offers the shot plan only for a video with more than one scene', () => {
      const plan = buildCardView('propose_brief', {}, [brief])?.cards[0]
        ?.actions?.[0];
      const prompt = plan?.kind === 'follow_up' ? plan.prompt : '';
      expect(prompt).toContain('generate_media(action=plan_video)');
      expect(prompt).toContain('brief_ab12');

      const oneScene = {
        ...brief,
        scenes: [{ durationSeconds: 8, id: 'scene-1', title: 'Open' }],
      } as AgentUiAction;
      const image = { ...brief, format: 'image' } as AgentUiAction;
      for (const card of [oneScene, image]) {
        const labels = buildCardView('propose_brief', {}, [
          card,
        ])?.cards[0]?.actions?.map((action) => action.label);
        expect(labels).not.toContain('Plan the shots');
      }
    });

    const versions: AgentUiAction = {
      briefId: 'brief_ab12',
      id: 'versions-brief_ab12-r1',
      rounds: 1,
      title: 'Versions',
      type: 'versions_card',
      versions: [
        {
          assetId: 'a1',
          assetKind: 'video',
          id: 'v1',
          label: 'Version 1',
          onBrand: {
            brandMode: 'approved_brand',
            kitRevision: 7,
            referenceId: 'post_9',
            rulesApplied: ['short-video'],
          },
          round: 1,
          status: 'ready',
          url: 'https://cdn.genfeed.ai/version-1.mp4',
        },
        {
          assetId: 'a2',
          assetKind: 'video',
          id: 'v2',
          label: 'Version 2',
          round: 1,
          status: 'processing',
        },
      ],
    };

    it('states round and on-brand once, as rows, not again as a subtitle', () => {
      const view = buildCardView('show_versions', {}, [versions]);
      const [ready] = view?.cards ?? [];

      expect(ready.facts?.map((fact) => fact.label)).toEqual(
        expect.arrayContaining(['Round', 'On brand']),
      );
      expect(ready.description).toBe('');
    });

    it('keeps the reason of a failed version as its only description', () => {
      const view = buildCardView('show_versions', {}, [
        {
          ...versions,
          versions: [
            {
              assetId: 'a3',
              assetKind: 'image',
              id: 'v3',
              label: 'Version 3',
              reason: 'The model refused the prompt',
              round: 1,
              status: 'failed',
            },
          ],
        },
      ]);

      expect(view?.cards[0].description).toBe('The model refused the prompt');
    });

    it('shows a card per version, why it is on brand, and a button for more', () => {
      const view = buildCardView('show_versions', {}, [versions]);

      expect(view?.layout).toBe('versions');
      expect(view?.cards).toHaveLength(3);
      const [ready, processing, more] = view?.cards ?? [];
      expect(ready.facts).toContainEqual({
        label: 'On brand',
        value: 'Brand kit revision 7; rule short-video; reference post_9.',
      });
      expect(ready.actions?.map((action) => action.label)).toEqual([
        'Use this',
        'Make variations',
        'Save draft',
      ]);
      expect(processing.facts).toContainEqual({
        label: 'Status',
        value: 'Generating',
      });
      expect(processing.actions?.map((action) => action.label)).toEqual([]);
      expect(ready).toMatchObject({
        kind: 'video',
        id: 'a1',
        url: 'https://cdn.genfeed.ai/version-1.mp4',
      });
      expect(processing).toMatchObject({
        kind: 'video',
        id: 'a2',
        isPending: true,
      });
      expect(more.actions?.[0]).toMatchObject({
        label: 'Generate more',
        prompt: expect.stringContaining('as round 2'),
      });
    });
  });
});
