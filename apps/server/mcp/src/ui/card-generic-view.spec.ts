import {
  getMcpCardKind,
  getMcpCatalogOperations,
  MCP_CATALOG_TOOL_NAMES,
} from '@genfeedai/actions';
import { testId } from '@helpers/testing/test-id.helper';
import { buildCardView } from '@mcp/ui/card-data';

const CARDED_OPERATIONS = MCP_CATALOG_TOOL_NAMES.filter((name) =>
  getMcpCardKind(name),
).flatMap((name) =>
  getMcpCatalogOperations(name).map((operation) => operation.executionName),
);

const ID = testId('generic-card');

function shownText(view: ReturnType<typeof buildCardView>): string {
  return JSON.stringify(
    view?.cards.map(({ description, facts, metrics, title }) => ({
      description,
      facts,
      metrics,
      title,
    })),
  );
}

describe('cards of operations with no card of their own', () => {
  it('gives every operation of a tool that opens a card a readable view', () => {
    expect(CARDED_OPERATIONS.length).toBeGreaterThan(76);
    const missing = CARDED_OPERATIONS.filter(
      (name) => !buildCardView(name, { id: ID, label: 'Launch' }, []),
    );
    expect(missing).toEqual([]);
  });

  it.each([null, undefined, [], {}, 'Done', 4, { id: ID }])(
    'never throws or leaves a card untitled for %j',
    (payload) => {
      for (const name of CARDED_OPERATIONS) {
        const view = buildCardView(name, payload, []);
        for (const card of view?.cards ?? []) {
          expect(card.title, name).toBeTruthy();
        }
      }
    },
  );

  it('lists one card per row, without ids, codes, addresses or markup', () => {
    const view = buildCardView(
      'get_stalled_items',
      {
        isTruncated: false,
        items: [
          {
            brandName: 'Acme',
            daysStalled: 12,
            isPinned: false,
            kind: 'draft_unreviewed',
            lastEvent: { at: '2026-01-02T10:00:00.000Z', type: 'created' },
            modelKey: 'vendor/model-1',
            ownerRef: ID,
            platform: 'linkedin',
            postId: ID,
            preview: '<p>Hello <b>world</b></p>',
            sourceUrl: 'https://example.com/a',
          },
        ],
        windowDays: 7,
      },
      [],
    );
    expect(view).toMatchObject({ title: 'Stalled items', total: 1 });
    expect(view?.cards[0]).toMatchObject({
      description: 'Hello world',
      facts: [
        { label: 'Brand name', value: 'Acme' },
        { label: 'Days stalled', value: '12' },
      ],
      platform: 'linkedin',
      title: 'Draft unreviewed',
    });
    expect(shownText(view)).not.toContain(ID);
    expect(shownText(view)).not.toMatch(/vendor|example\.com|_|<p>/);
  });

  it('names platforms the way people do, also inside a nested value', () => {
    const [card] =
      buildCardView('get_newsletter_results', {
        byPlatform: { linkedin: 3, twitter: 40 },
        timeRange: '7d',
      })?.cards ?? [];

    expect(card.facts).toEqual([
      { label: 'By platform: LinkedIn', value: '3' },
      { label: 'By platform: X', value: '40' },
      { label: 'Period', value: 'Last 7 days' },
    ]);
  });

  it('leads a conversation and an approval with who and what', () => {
    const [conversation] =
      buildCardView('get_social_conversations', [
        {
          inboundSequence: 14,
          isInboxVisible: true,
          latestMessageText: 'Do you ship to Norway?',
          participantHandle: 'maya_makes',
          participantName: 'Maya Lind',
          platform: 'twitter',
          status: 'open',
          unreadCount: 2,
        },
      ])?.cards ?? [];
    expect(conversation).toMatchObject({
      description: 'Do you ship to Norway?',
      facts: [
        { label: 'Handle', value: '@maya_makes' },
        { label: 'Unread', value: '2' },
      ],
      title: 'Maya Lind',
    });

    const [approval] =
      buildCardView('get_inbox', [
        {
          actionSummary: 'Schedule a post for Friday',
          actionTitle: 'Schedule post',
          brandLabel: 'North Peak',
          sourceLabel: 'schedule_release',
          status: 'pending',
        },
      ])?.cards ?? [];
    expect(approval).toMatchObject({
      description: 'Schedule a post for Friday',
      facts: [{ label: 'Brand', value: 'North Peak' }],
      title: 'Schedule post',
    });
  });

  it('keeps the full total and at most 24 cards of a long list', () => {
    const projects = Array.from({ length: 30 }, (_, index) => ({
      name: `Project ${index}`,
    }));
    const view = buildCardView(
      'get_clipper_projects',
      { projects, totalProjects: 90 },
      [],
    );
    expect(view?.cards).toHaveLength(24);
    expect(view?.total).toBe(90);
    expect(new Set(view?.cards.map((card) => card.id)).size).toBe(24);
  });

  it('shows an empty list as empty', () => {
    expect(buildCardView('get_presets', { presets: [] }, [])).toMatchObject({
      cards: [],
      total: 0,
    });
  });

  it('opens the one thing a result wraps', () => {
    const view = buildCardView(
      'create_newsletter_draft',
      {
        issue: {
          content: '<p>Body</p>',
          id: ID,
          label: 'Weekly',
          status: 'draft',
        },
      },
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      description: 'Body',
      facts: [],
      status: 'draft',
      title: 'Weekly',
    });
  });

  it('reads JSON:API rows through their attributes', () => {
    const view = buildCardView(
      'get_tasks',
      [
        {
          attributes: { priority: 'high', status: 'todo', title: 'Write' },
          id: ID,
          type: 'task',
        },
      ],
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      facts: [{ label: 'Priority', value: 'High' }],
      status: 'todo',
      title: 'Write',
    });
  });

  it('confirms a write that returns only ids', () => {
    const view = buildCardView(
      'send_newsletter',
      { newsletterId: ID, sendId: ID },
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      facts: [],
      status: 'completed',
      title: 'Send newsletter',
    });
  });

  it('writes a conversation as its messages', () => {
    const view = buildCardView(
      'get_social_conversation',
      {
        conversation: {
          messages: [
            { author: 'Ann', id: ID, text: 'Hello' },
            { author: 'Bob', id: ID, text: 'Hi' },
          ],
        },
      },
      [],
    );
    expect(view?.cards[0]?.description).toBe('- Ann: Hello\n- Bob: Hi');
  });
});

describe('visual code cards', () => {
  const catalog = {
    creditsPerSecond: null,
    defaultModelKey: 'vendor/model-a',
    defaultSettings: {
      durationFrames: 150,
      fps: 30,
      height: 1080,
      width: 1920,
    },
    isAvailable: false,
    limits: {
      allowedFps: [24, 30],
      maxDurationSeconds: 60,
      maxHeight: 1920,
      maxWidth: 1920,
    },
    models: [
      {
        isAvailable: true,
        key: 'vendor/model-a',
        label: 'Model A',
        unavailableReason: 'vision_support_unverified',
      },
      {
        isAvailable: false,
        key: 'vendor/model-b',
        label: 'Model B',
        unavailableReason: 'visual_model_unpriced_or_unavailable',
      },
    ],
    outputFormats: ['mp4', 'png'],
    rendererVersion: '4.0.1',
    unavailableReason: 'visual_code_renderer_unavailable',
  };

  it('says only that rendering is off when the renderer is offline', () => {
    const view = buildCardView('get_visual_code_catalog', catalog, []);
    expect(view?.cards[0]).toMatchObject({
      description:
        'The renderer is offline, so nothing can be rendered right now.',
      facts: [{ label: 'Rendering', value: 'Unavailable' }],
      title: 'Motion graphics',
    });
    expect(view?.cards[0]?.facts).toHaveLength(1);
    expect(shownText(view)).not.toMatch(/renderer_|vendor|4\.0\.1|Model A/);
  });

  it('shows the models and limits when rendering works', () => {
    const view = buildCardView(
      'get_visual_code_catalog',
      {
        ...catalog,
        isAvailable: true,
        limits: { ...catalog.limits, maxPixels: 2_073_600 },
        unavailableReason: undefined,
      },
      [],
    );
    expect(view?.cards[0]?.facts).toMatchObject([
      { label: 'Rendering', value: 'Available' },
      { label: 'Default model', value: 'Model A' },
      { items: [{ label: 'Model A' }], label: 'Models' },
      { label: 'Unavailable models', value: '1 of 2' },
      { label: 'Largest size', value: '1920 × 1920' },
      { label: 'Most pixels per frame', value: '2,073,600' },
      { label: 'Longest video', value: '60s' },
      { label: 'Frame rates', value: '24, 30 fps' },
      { label: 'Formats', value: 'MP4, PNG' },
    ]);
    expect(shownText(view)).not.toMatch(/vendor|4\.0\.1/);
  });

  it('shows the most a run can cost', () => {
    const view = buildCardView(
      'quote_visual_code_generation',
      {
        authoringCredits: 2,
        isByok: false,
        maximumCredits: 15,
        outputRequests: [{ format: 'mp4' }],
        settings: catalog.defaultSettings,
      },
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      facts: [
        { label: 'Size', value: '1920 × 1080' },
        { label: 'Length', value: '5s' },
        { label: 'Frame rate', value: '30 fps' },
        { label: 'Output', value: 'MP4' },
      ],
      metrics: [
        { isPrimary: true, label: 'Credits at most', value: '15' },
        { label: 'Writing', value: '2' },
      ],
    });
  });
});

describe('workspace cards', () => {
  it('names an activity by what happened and what it cost', () => {
    const view = buildCardView(
      'get_activity',
      [
        {
          attributes: {
            brandLabel: 'Acme',
            key: 'credits-remove',
            value: '{"description":"Video generation","value":78}',
          },
          id: ID,
        },
        { attributes: { key: 'post-created', value: 'not json' }, id: 'b' },
      ],
      [],
    );
    expect(view?.cards).toMatchObject([
      {
        facts: [
          { label: 'Credits used', value: '78' },
          { label: 'Brand', value: 'Acme' },
        ],
        title: 'Video generation',
      },
      { facts: [], title: 'Post created' },
    ]);
  });

  it('shows how complete a brand is and what is missing', () => {
    const view = buildCardView(
      'get_brand_completeness',
      { incompleteFieldKeys: ['contentTypes'], overallScore: 80 },
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      facts: [{ label: 'Still missing', value: 'Content types' }],
      metrics: [{ label: 'Complete', value: '80%' }],
    });
  });

  it('splits brand context into what is in use and what is empty', () => {
    const view = buildCardView(
      'get_brand_context',
      {
        brandName: 'Acme',
        layerStatus: [
          { isEmpty: false, layer: 'identity' },
          { isEmpty: true, layer: 'brandMemory' },
        ],
        layers: { identity: { description: 'Makes tools' } },
      },
      [],
    );
    expect(view?.cards[0]).toMatchObject({
      description: 'Makes tools',
      facts: [
        { label: 'In use', value: 'Identity' },
        { label: 'Empty', value: 'Brand memory' },
      ],
      title: 'Acme',
    });
  });
});
