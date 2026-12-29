import { getToolsForSurface, toMcpTools } from '@genfeedai/actions';
import { isPublicMcpRequest } from '@mcp/mcp/public-discovery';
import type { McpCardView } from '@mcp/shared/interfaces/mcp-app.interface';
import { ACCOUNT_AVATAR_ORIGINS } from '@mcp/ui/avatar-origins';
import { cardResource } from '@mcp/ui/card-app';
import {
  buildCardView,
  MCP_APP_MIME_TYPE,
  MCP_CARD_RESOURCE_URI,
  withApprovalCard,
  withCardMetadata,
  withCardResult,
} from '@mcp/ui/card-data';
import { safeCardUrl } from '@mcp/ui/card-fields';

describe('MCP Apps card contract', () => {
  it('converts content HTML before truncating the card and preserves the source response', () => {
    const content = `<p>${'A'.repeat(3990)}</p><p><img src="https://cdn.genfeed.ai/demo.gif" alt="Demo"></p><p>Second paragraph</p>`;
    const source = { data: { id: 'article-1', content } };
    const result = withCardResult('get_articles', {
      content: [],
      structuredContent: source,
    });
    expect(result.structuredContent.data.content).toBe(content);
    expect(result.structuredContent).toMatchObject({
      genfeedCards: {
        cards: [
          {
            body: `${'A'.repeat(3990)}\n\nSecond paragraph`,
            description: `${'A'.repeat(3990)}\n\nSecond p`,
          },
        ],
      },
    });
  });

  it('links content tools to a public HTML resource, preserving existing metadata', () => {
    const tools = toMcpTools(getToolsForSurface('mcp'));
    for (const name of [
      'get_content',
      'get_assets',
      'generate_media',
      'generate_text',
      'get_context',
    ]) {
      const tool = tools.find((item) => item.name === name);
      expect(tool, name).toBeDefined();
      if (!tool) continue;
      expect(withCardMetadata(tool)).toMatchObject({
        ...tool,
        _meta: { ...tool._meta, ui: { resourceUri: MCP_CARD_RESOURCE_URI } },
      });
    }
    const unrelated = tools.find((item) => item.name === 'manage_social');
    if (!unrelated) throw new Error('Missing manage_social');
    expect(withCardMetadata(unrelated)).toBe(unrelated);
    const resource = cardResource();
    expect(resource.mimeType).toBe(MCP_APP_MIME_TYPE);
    expect(resource.text).toContain('<!doctype html>');
    expect(
      isPublicMcpRequest({
        jsonrpc: '2.0',
        method: 'resources/read',
        params: { uri: resource.uri },
      }),
    ).toBe(true);
    expect(
      isPublicMcpRequest({
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'get_content' },
      }),
    ).toBe(false);
  });

  it('maps real post fields and preserves counts without inventing media URLs', () => {
    const view = buildCardView('get_posts', {
      posts: [
        {
          id: 'p1',
          label: 'Launch',
          description: 'Our new release',
          platform: 'linkedin',
          status: 'DRAFT',
          scheduledDate: '2026-09-23',
        },
      ],
      total: 30,
    });
    expect(view).toMatchObject({
      cards: [
        {
          id: 'p1',
          title: 'Launch',
          description: 'Our new release',
          kind: 'post',
          status: 'DRAFT',
          platform: 'linkedin',
          date: '2026-09-23',
        },
      ],
      total: 30,
    });
    expect(view?.cards[0].url).toBeUndefined();
    expect(
      buildCardView('get_posts', { post: { id: 'p2', label: 'Detail' } })
        ?.cards[0].id,
    ).toBe('p2');
  });

  it('sends only the first 35 slides of an oversized post to the preview', () => {
    const media = Array.from({ length: 36 }, (_, order) => ({
      assetId: `slide-${order}`,
      kind: 'image',
      order,
      url: `https://cdn.genfeed.ai/slide-${order}.png`,
    }));
    const view = buildCardView('get_posts', { post: { id: 'draft', media } });

    expect(view?.cards[0].media?.map((item) => item.id)).toEqual(
      media.slice(0, 35).map((item) => item.assetId),
    );
  });

  it('labels a TikTok Inbox receipt as delivered to the Inbox instead of published', () => {
    const view = buildCardView('get_posts', {
      posts: [
        {
          id: 'inbox',
          isProviderDraft: true,
          label: 'Inbox clip',
          platform: 'tiktok',
          state: 'published',
        },
        {
          id: 'live',
          label: 'Live clip',
          platform: 'tiktok',
          state: 'published',
        },
      ],
      total: 2,
    });

    expect(view?.cards.map((card) => [card.id, card.status])).toEqual([
      ['inbox', 'Delivered to TikTok Inbox'],
      ['live', 'published'],
    ]);
  });

  it.each([
    ['scheduled', 'cancelled', 'cancelled'],
    ['scheduled', 'paused', 'paused'],
    ['scheduled', 'skipped', 'skipped'],
    ['public', 'published', 'published'],
    // Only the legacy status says a live post is not public.
    ['unlisted', 'published', 'unlisted'],
  ])(
    'reads a post with status %s and state %s as %s',
    (status, state, shown) => {
      const view = buildCardView('get_posts', {
        posts: [{ id: 'post', label: 'Post', platform: 'x', state, status }],
        total: 1,
      });

      expect(view?.cards[0].status).toBe(shown);
    },
  );

  it.each([
    ['image', 'image'],
    ['video', 'video'],
    ['music', 'audio'],
    ['voice', 'audio'],
  ])('preserves generate %s media and status', (assetKind, kind) => {
    expect(
      buildCardView('generate', {
        id: 'asset',
        assetKind,
        cdnUrl: 'https://cdn.genfeed.ai/file',
        status: 'PROCESSING',
      })?.cards[0],
    ).toMatchObject({
      id: 'asset',
      kind,
      status: 'PROCESSING',
      url: 'https://cdn.genfeed.ai/file',
    });
  });

  it('keeps a generic media card when a generate result names no asset kind', () => {
    expect(
      buildCardView('generate', { id: 'asset', status: 'PROCESSING' })?.cards[0]
        .kind,
    ).toBe('media');
  });

  it.each([
    ['edit', 'image'],
    ['reframe', 'image'],
    ['upscale', 'image'],
    ['merge', 'video'],
  ])('renders transform_media %s as a %s card', (_operation, kind) => {
    expect(
      buildCardView('transform_media', {
        id: 'asset',
        kind,
        status: 'processing',
      })?.cards[0],
    ).toMatchObject({ id: 'asset', kind, status: 'processing' });
  });

  it('keeps a generic media card when a transform_media result names no kind', () => {
    expect(
      buildCardView('transform_media', { id: 'asset' })?.cards[0].kind,
    ).toBe('media');
  });

  it.each([
    'generate_image',
    'generate_video',
    'generate_music',
    'generate_voice',
    'merge_videos',
    'create_article',
  ])('no longer builds cards for the removed %s tool', (name) => {
    expect(buildCardView(name, { id: 'asset' })).toBeUndefined();
  });

  it('renders generate_content articles as article cards and social copy as posts', () => {
    const article = buildCardView('generate_content', {
      articleId: 'art-1',
      content: 'Body',
      title: 'Guide',
      type: 'standard',
    });
    expect(article?.cards[0]).toMatchObject({
      id: 'art-1',
      kind: 'article',
      title: 'Guide',
    });

    const social = buildCardView('generate_content', {
      content: 'LinkedIn post',
      hashtags: [],
    });
    expect(social?.cards[0]).toMatchObject({ kind: 'post' });
  });

  it('builds article cards for both get_articles modes', () => {
    expect(
      buildCardView('get_articles', { id: 'a1', title: 'One' })?.cards[0].kind,
    ).toBe('article');
    expect(
      buildCardView('get_articles', [{ id: 'a1', title: 'One' }])?.cards[0]
        .kind,
    ).toBe('article');
  });

  it('renders every generated variation once in the responsive post layout', () => {
    const data = {
      content: 'First caption',
      variations: [
        { content: 'First caption', hashtags: [] },
        { content: 'Second caption', hashtags: [] },
      ],
    };
    const result = withCardResult('generate_content', {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: { data },
    });
    expect(result.structuredContent.data).toBe(data);
    expect(result).toMatchObject({
      structuredContent: {
        genfeedCards: {
          cards: [
            {
              description: 'First caption',
              kind: 'post',
              title: 'Variation 1',
            },
            {
              description: 'Second caption',
              kind: 'post',
              title: 'Variation 2',
            },
          ],
          layout: 'posts',
          total: 2,
        },
      },
    });
  });

  it.each([undefined, [], [{ content: 'Only caption' }]])(
    'keeps the single-result preview with variations %j',
    (variations) => {
      expect(
        buildCardView('generate_content', {
          content: 'Only caption',
          variations,
        }),
      ).toMatchObject({
        cards: [{ description: 'Only caption', kind: 'post', title: 'Post' }],
        total: 1,
      });
    },
  );

  it('ignores variation collections for generated articles and other tools', () => {
    const data = {
      articleId: 'article-1',
      content: 'Article body',
      title: 'Article title',
      variations: [{ content: 'Unrelated caption' }],
    };
    expect(buildCardView('generate_content', data)?.cards).toMatchObject([
      {
        body: 'Article body',
        description: 'Article body',
        kind: 'article',
        title: 'Article title',
      },
    ]);
    expect(buildCardView('create_post', data)?.cards).toMatchObject([
      { description: 'Article body', kind: 'post', title: 'Article title' },
    ]);
  });

  it.each(['get_article', 'search_articles', 'get_video_status'])(
    'no longer builds cards for the removed %s tool',
    (name) => {
      expect(buildCardView(name, { id: 'a1' })).toBeUndefined();
    },
  );

  it('maps job categories and bounds lists', () => {
    expect(
      buildCardView('get_job_status', { id: 'job', category: 'VIDEO' })
        ?.cards[0].kind,
    ).toBe('video');
    expect(buildCardView('get_assets', [])?.cards).toEqual([]);
    const view = buildCardView(
      'get_assets',
      Array.from({ length: 30 }, () => ({ prompt: 'x'.repeat(5000) })),
    );
    expect(view?.cards).toHaveLength(24);
    expect(view?.total).toBe(30);
    expect(view?.cards[0].description).toHaveLength(4000);
  });

  it('shows the account as an organization card and a credits card (#7179)', () => {
    const view = buildCardView('get_account', {
      credits: { balance: 88 },
      profile: {
        brandCount: 2,
        brandName: 'Beta',
        brands: [
          { id: 'brand-1', name: 'Acme' },
          { id: 'brand-2', name: 'Beta' },
        ],
        isOnboardingCompleted: true,
        organizationId: 'org-private',
        organizationName: 'Acme Studio',
        role: 'admin',
      },
      usage: { currentBalance: 88, usage30Days: 40, usage7Days: 12 },
    });

    expect(view?.layout).toBe('cards');
    expect(view?.cards.map((card) => card.title)).toEqual([
      'Acme Studio',
      'Credits',
    ]);
    expect(view?.cards[0]).toMatchObject({ hasAvatar: true, status: 'Admin' });
    expect(view?.cards[0].facts).toEqual([
      {
        items: [{ hasAvatar: true, label: 'Beta' }],
        label: 'Active brand',
        value: 'Beta',
      },
      {
        items: [
          { hasAvatar: true, label: 'Acme' },
          { hasAvatar: true, label: 'Beta' },
        ],
        label: 'Brands',
        value: 'Acme, Beta',
      },
      { label: 'Account setup', status: 'completed', value: 'Complete' },
    ]);
    expect(view?.cards[1].metrics).toEqual([
      { isPrimary: true, label: 'Available', value: '88' },
      {
        isPrimary: false,
        label: 'Used in 7 days',
        trend: undefined,
        value: '12',
      },
      { isPrimary: false, label: 'Used in 30 days', value: '40' },
    ]);
  });

  it('tells an account with no brands what to do next (#7176)', () => {
    const view = buildCardView('get_account', {
      profile: { brandCount: 0, brands: [], role: 'user' },
    });

    expect(view?.cards[0].title).toBe('Genfeed account');
    expect(view?.cards[0].facts).toContainEqual({
      label: 'Brands',
      value: 'None yet. Create one in Genfeed to generate.',
    });
  });

  it('shows missing brand access instead of "None yet"', () => {
    const account = buildCardView('get_account', {
      profile: {
        brandAccessMessage: 'You have no brand access. Ask an admin.',
        brandCount: 0,
        brands: [],
        organizationBrandCount: 4,
      },
    });
    expect(account?.cards[0].facts).toContainEqual({
      label: 'Brands',
      value: 'You have no brand access. Ask an admin.',
    });

    const brands = buildCardView('get_brands', {
      brandAccessMessage: 'You have no brand access. Ask an admin.',
      brands: [],
      organizationBrandCount: 4,
    });
    expect(brands?.cards).toEqual([
      expect.objectContaining({
        description: 'You have no brand access. Ask an admin.',
        title: 'No brand access',
      }),
    ]);
  });

  it('lists brands by name and renders a single brand lookup', () => {
    const list = buildCardView('get_brands', {
      brands: [
        { id: 'b1', isActive: true, label: 'Acme', name: 'acme', slug: 'acme' },
        { id: 'b2', label: '', name: 'Beta', slug: 'beta' },
      ],
    });
    expect(list?.cards.map((card) => card.title)).toEqual(['Acme', 'Beta']);
    expect(list?.cards[0]).toMatchObject({
      facts: [{ label: 'Handle', value: 'acme' }],
      status: 'Active',
    });
    expect(list?.total).toBe(2);

    const one = buildCardView('get_brands', {
      brand: { id: 'b1', label: 'Acme', slug: 'acme' },
    });
    expect(one?.cards).toHaveLength(1);
  });

  it('gives each brand its logo and a Select action', () => {
    const view = buildCardView('get_brands', {
      brands: [
        {
          id: 'b1',
          label: 'Acme',
          logo: {
            category: 'LOGO',
            cdnUrl: 'https://cdn.genfeed.ai/logos/acme.png?sig=1',
            id: 'asset-1',
          },
          slug: 'acme',
        },
        { id: 'b2', label: 'Beta', logo: { cdnUrl: 'javascript:alert(1)' } },
      ],
    });

    expect(view?.cards[0]).toMatchObject({
      actions: [{ brandId: 'b1', kind: 'select_brand', label: 'Select' }],
      avatarUrl: 'https://cdn.genfeed.ai/logos/acme.png?sig=1',
    });
    expect(view?.cards[1].avatarUrl).toBeUndefined();
  });

  it('keeps signed logo URLs out of the data the model reads', () => {
    const logo = { cdnUrl: 'https://cdn.genfeed.ai/a.png', id: 'asset-1' };
    const result = withCardResult('get_brands', {
      content: [],
      structuredContent: {
        data: { brands: [{ id: 'b1', label: 'Acme', logo }] },
      },
    });

    expect(result.structuredContent?.data).toEqual({
      brands: [{ id: 'b1', label: 'Acme' }],
    });
    const { genfeedCards } = result.structuredContent as unknown as {
      genfeedCards: McpCardView;
    };
    expect(genfeedCards.cards[0].avatarUrl).toBe(logo.cdnUrl);
  });

  it('shows each brand logo on the account card and keeps it out of the data the model reads', () => {
    const logo = {
      cdnUrl: 'https://cdn.genfeed.ai/logos/acme?sig=1',
      id: 'a1',
    };
    const result = withCardResult('get_account', {
      content: [],
      structuredContent: {
        data: {
          profile: {
            brandCount: 2,
            brands: [
              { id: 'b1', logo, name: 'Acme' },
              { id: 'b2', name: 'Beta' },
            ],
            organizationLogoUrl: 'https://cdn.genfeed.ai/logos/studio?sig=1',
            organizationName: 'Studio',
          },
        },
      },
    });

    expect(result.structuredContent?.data).toEqual({
      profile: {
        brandCount: 2,
        brands: [
          { id: 'b1', name: 'Acme' },
          { id: 'b2', name: 'Beta' },
        ],
        organizationName: 'Studio',
      },
    });
    const { genfeedCards } = result.structuredContent as unknown as {
      genfeedCards: McpCardView;
    };
    expect(genfeedCards.cards[0].avatarUrl).toBe(
      'https://cdn.genfeed.ai/logos/studio?sig=1',
    );
    expect(genfeedCards.cards[0].facts?.[0].items).toEqual([
      { avatarUrl: logo.cdnUrl, hasAvatar: true, label: 'Acme' },
      { avatarUrl: undefined, hasAvatar: true, label: 'Beta' },
    ]);
  });

  it('builds the workspace card from the organizations and the active brands', () => {
    const data = {
      activeOrganizationId: 'org-b',
      brands: [{ id: 'brand-1', label: 'Beta Studio' }],
      canSwitchOrganizations: true,
      organizations: [
        { id: 'org-a', isActive: false, label: 'Acme' },
        { id: 'org-b', isActive: true, label: 'Beta' },
      ],
    };
    {
      const view = buildCardView('get_orgs', data);
      expect(view?.layout).toBe('organizations');
      expect(view?.cards.map((card) => card.title)).toEqual(['Beta Studio']);
      expect(view?.organizations).toEqual({
        activeId: 'org-b',
        canSwitch: true,
        choices: [
          { id: 'org-a', isActive: false, label: 'Acme' },
          { id: 'org-b', isActive: true, label: 'Beta' },
        ],
      });
    }
  });

  it('offers no switching with a single organization or without consent', () => {
    expect(
      buildCardView('get_orgs', {
        canSwitchOrganizations: true,
        organizations: [{ id: 'org-a', isActive: true, label: 'Acme' }],
      })?.organizations?.canSwitch,
    ).toBe(false);
    expect(
      buildCardView('get_orgs', {
        organizations: [
          { id: 'org-a', isActive: true, label: 'Acme' },
          { id: 'org-b', isActive: false, label: 'Beta' },
        ],
      })?.organizations?.canSwitch,
    ).toBe(false);
  });

  it('converts release HTML before limiting the card without editing the publication', () => {
    const body = 'a'.repeat(4000);
    const baseContent = `<p>Q&amp;A</p><img src="https://example.com/image.png"><p>${body}</p>`;
    const release = {
      attributes: { baseContent, status: 'PUBLISHED' },
      id: 'release-1',
    };
    const view = buildCardView('get_scheduled_release', release);

    expect(view?.cards[0].description).toBe(`Q&A\n\n${body.slice(0, 3995)}`);
    expect(release.attributes.baseContent).toBe(baseContent);
  });

  it('summarizes a scheduled release with its channels and state', () => {
    const view = buildCardView('get_scheduled_release', {
      baseContent: 'Launch day',
      brandName: 'Acme',
      id: 'release-1',
      scheduledAt: '2026-10-20T09:00:00.000Z',
      status: 'SCHEDULED',
      targets: [
        { executionState: 'queued', platform: 'linkedin' },
        { platform: 'x' },
      ],
      timezone: 'Europe/Amsterdam',
      title: 'Launch',
    });

    expect(view?.cards).toHaveLength(1);
    expect(view?.cards[0]).toMatchObject({
      date: '2026-10-20T09:00:00.000Z',
      description: 'Launch day',
      status: 'Scheduled',
      title: 'Launch',
    });
    expect(view?.cards[0].facts).toEqual([
      {
        items: [
          { label: 'linkedin', platform: 'linkedin', status: 'queued' },
          { label: 'x', platform: 'x', status: '' },
        ],
        label: 'Channels',
        value: 'linkedin, x',
      },
      { label: 'Brand', value: 'Acme' },
      { label: 'Timezone', value: 'Europe/Amsterdam' },
    ]);
  });

  it('lists every queued reply of a release once, with the channel it is for', () => {
    const view = buildCardView('get_scheduled_release', {
      attachments: [
        { body: 'Make yours', kind: 'thread', platform: null },
        { body: 'Only here', kind: 'comment', platform: 'linkedin' },
        { body: 'Footer', kind: 'signature' },
      ],
      id: 'release-1',
      targets: [
        {
          attachments: [
            { body: 'genfeed.ai', kind: 'comment' },
            { body: 'Make yours', kind: 'thread' },
            { body: 'Only here', kind: 'comment' },
          ],
          platform: 'twitter',
        },
      ],
      title: 'Launch',
    });

    expect(view?.cards[0].facts?.slice(1)).toEqual([
      { label: 'Thread post (all channels)', value: 'Make yours' },
      { label: 'Comment (linkedin)', value: 'Only here' },
      { label: 'Comment (twitter)', value: 'genfeed.ai' },
      { label: 'Comment (twitter)', value: 'Only here' },
    ]);
  });

  it('shows a partly scheduled batch with what was scheduled, left out and refused (#13003)', () => {
    const view = buildCardView('create_scheduled_release', {
      created: [
        { index: 0, releaseId: 'release-a' },
        { index: 3, releaseId: 'release-d' },
      ],
      errors: [{ index: 2, message: 'Channel disconnected' }],
      excludedIndexes: [1],
      total: 4,
    });

    expect(view?.cards).toHaveLength(1);
    expect(view?.cards[0]).toMatchObject({
      status: 'Partly scheduled',
      title: 'Scheduled 2 of 4 posts',
    });
    expect(view?.cards[0].facts).toEqual([
      { label: 'Scheduled', value: '2' },
      { label: 'Left out by the reviewer', value: '1' },
      { label: 'Could not be scheduled', value: '1' },
      { label: 'Post 3', value: 'Channel disconnected' },
    ]);
  });

  it('shows a fully scheduled batch as scheduled', () => {
    const view = buildCardView('create_scheduled_release', {
      created: [{ index: 0, releaseId: 'release-a' }],
      errors: [],
      total: 1,
    });

    expect(view?.cards[0]).toMatchObject({
      status: 'Scheduled',
      title: 'Scheduled 1 post',
    });
  });

  it('reads a release delivered as a JSON:API resource (#7276)', () => {
    const view = buildCardView('get_scheduled_release', {
      attributes: {
        baseContent: 'Launch day',
        scheduledAt: '2026-10-20T09:00:00.000Z',
        status: 'SCHEDULED',
        targets: [{ executionState: 'queued', platform: 'linkedin' }],
        title: 'Launch',
      },
      id: 'release-1',
      type: 'post-groups',
    });

    expect(view?.cards[0]).toMatchObject({
      date: '2026-10-20T09:00:00.000Z',
      id: 'release-1',
      status: 'Scheduled',
      title: 'Launch',
    });
    expect(view?.cards[0].facts).toEqual([
      {
        items: [{ label: 'linkedin', platform: 'linkedin', status: 'queued' }],
        label: 'Channels',
        value: 'linkedin',
      },
    ]);
  });

  it('shows the brand count when names are unavailable (#7276)', () => {
    const view = buildCardView('get_account', {
      profile: { brandCount: 3, organizationName: 'Acme Studio' },
    });

    expect(view?.cards[0].facts).toEqual([{ label: 'Brands', value: '3' }]);
  });

  it('rounds credits to two decimals and groups thousands', () => {
    const view = buildCardView('get_account', {
      credits: { balance: 10230.381278999994 },
      usage: { trendPercentage: 12.349, usage7Days: 0.1 + 0.2 },
    });

    expect(view?.cards[0].metrics).toEqual([
      { isPrimary: true, label: 'Available', value: '10,230.38' },
      {
        isPrimary: false,
        label: 'Used in 7 days',
        trend: { direction: 'up', label: '12.35%' },
        value: '0.3',
      },
    ]);
    expect(view?.isCountHidden).toBe(true);
  });

  it('gives workspace brands the same card as the brands list', () => {
    const view = buildCardView('get_orgs', {
      activeOrganizationId: 'org-1',
      brands: [
        {
          description: 'Truth Seeker',
          id: 'b1',
          isActive: true,
          label: 'Acme',
          slug: 'acme',
        },
      ],
      organizations: [{ id: 'org-1', label: 'Acme Studio' }],
    });

    expect(view?.cards[0]).toMatchObject({
      actions: [{ brandId: 'b1', kind: 'select_brand', label: 'Select' }],
      description: 'Truth Seeker',
      facts: [{ label: 'Handle', value: 'acme' }],
      hasAvatar: true,
      status: 'Active',
    });
  });

  it('titles list views by what they hold, not by the tool name', () => {
    expect(buildCardView('get_posts', { posts: [{ id: 'p1' }] })?.title).toBe(
      'Posts',
    );
    expect(
      buildCardView('get_articles', { articles: [{ id: 'a1' }] })?.title,
    ).toBe('Articles');
    expect(buildCardView('get_assets', { assets: [{ id: 'a1' }] })?.title).toBe(
      'Library',
    );
  });

  it('shows the usage ceiling once in the approval card', () => {
    const pricingSummary = 'Up to 174 credits. Unused credits are returned.';
    const result = withApprovalCard({
      isError: true,
      structuredContent: {
        approvalId: 'approval',
        code: 'approval_pending',
        estimatedCredits: 174,
        maximumCredits: 174,
        pricingSummary,
        toolName: 'generate',
      },
    });
    const card = result.structuredContent?.genfeedCards?.cards[0];
    expect(card?.description).toBe(pricingSummary);
    expect(JSON.stringify(card)).not.toContain('Estimated cost');
  });
  it('shows the avatar rate alongside the approval total', () => {
    const pricingSummary =
      'About 30 seconds at roughly 13 credits per second of avatar video.';
    const result = withApprovalCard({
      isError: true,
      structuredContent: {
        approvalId: 'apr-1',
        code: 'approval_pending',
        estimatedCredits: 392,
        pricingSummary,
        toolName: 'generate',
      },
    });
    expect(result.structuredContent?.genfeedCards?.cards[0]).toMatchObject({
      description: pricingSummary,
      facts: [{ label: 'Estimated cost', value: '392 credits' }],
    });
  });

  it('turns a queued write into an approval card that declines in place and approves in the inbox', () => {
    const result = withApprovalCard({
      content: [{ text: 'needs approval', type: 'text' }],
      isError: true,
      structuredContent: {
        approvalId: 'apr-1',
        canResolveApproval: true,
        code: 'approval_pending',
        estimatedCredits: 12.345678,
        nextStepUrl: 'https://app.genfeed.ai/publishing/approvals?approval=x',
        toolName: 'create_post',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(result.isError).toBe(true);
    expect(view).toMatchObject({ isApproval: true, title: 'Approval needed' });
    expect(view.cards[0]).toMatchObject({
      facts: [{ label: 'Estimated cost', value: '12.35 credits' }],
      linkLabel: 'Review in Genfeed',
      status: 'pending_approval',
      title: 'Create post',
    });
    expect(view.cards[0].actions).toEqual([
      {
        approvalId: 'apr-1',
        decision: 'decline',
        kind: 'resolve_approval',
        label: 'Decline',
      },
    ]);
  });

  it('adds Approve before Decline when the connection can prove a click on the card', () => {
    const result = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-1',
        canApproveInCard: true,
        canResolveApproval: true,
        code: 'approval_pending',
        toolName: 'create_post',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(view.cards[0].actions).toEqual([
      {
        approvalId: 'apr-1',
        decision: 'approve',
        kind: 'resolve_approval',
        label: 'Approve',
      },
      {
        approvalId: 'apr-1',
        decision: 'decline',
        kind: 'resolve_approval',
        label: 'Decline',
      },
    ]);
  });

  it('offers no buttons to a connection that can neither answer nor resolve approvals', () => {
    const result = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-1',
        canResolveApproval: false,
        code: 'approval_pending',
        toolName: 'create_post',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(view.cards[0].actions).toBeUndefined();
  });

  it.each([
    ['a batch shown in full', true, ['Approve all 3', 'Decline']],
    ['a batch that could not be shown in full', false, []],
  ])(
    'puts Approve all on a batch card only for %s',
    (_label, isApprovableHere, labels) => {
      const posts = [0, 1, 2].map((index) => ({
        accountHandle: 'brand',
        accountLabel: 'Brand account',
        index,
        media: [],
        platform: 'instagram',
        scheduledAt: `2026-11-1${5 + index}T08:00:00.000Z`,
        text: `Post ${index + 1}`,
        title: `Post ${index + 1}`,
      }));
      const result = withApprovalCard({
        content: [],
        isError: true,
        structuredContent: {
          approvalId: 'apr-9',
          batch: { invalid: [], isApprovableHere, posts, total: 3 },
          canApproveInCard: true,
          canResolveApproval: true,
          code: 'approval_pending',
          toolName: 'create_scheduled_release',
        },
      });

      const view = result.structuredContent?.genfeedCards as McpCardView;
      const closing = view.cards[view.cards.length - 1];
      expect(closing.actions?.map((action) => action.label) ?? []).toEqual(
        labels,
      );
    },
  );

  describe('the scheduling review card (#13003)', () => {
    const reviewPosts = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        accountHandle: 'brand',
        accountLabel: 'Brand account',
        index,
        media:
          index === 1
            ? [
                {
                  kind: 'image',
                  order: 0,
                  url: 'https://cdn.genfeed.ai/1.png',
                },
                {
                  kind: 'image',
                  order: 1,
                  url: 'https://cdn.genfeed.ai/2.png',
                },
              ]
            : [],
        platform: index === 1 ? 'instagram' : 'linkedin',
        scheduledAt: `2026-12-2${index}T10:00:00.000Z`,
        text: `Full caption ${index + 1}`,
        timezone: 'Europe/Malta',
        title: `Post ${index + 1}`,
      }));
    const reviewView = (
      count: number,
      extra: Record<string, unknown> = {},
      isApprovableHere = true,
    ) => {
      const result = withApprovalCard({
        content: [],
        isError: true,
        structuredContent: {
          approvalId: 'apr-7',
          batch: {
            invalid: [],
            isApprovableHere,
            posts: reviewPosts(count),
            total: count,
          },
          canApproveInCard: true,
          code: 'approval_pending',
          nextStepUrl: 'https://app.genfeed.ai/acme/main/publishing/approvals',
          scheduleReview: {
            details: Array.from({ length: count }, (_, index) => ({
              channels: [index === 1 ? 'instagram' : 'linkedin'],
              index,
              settings: index === 1 ? ['instagram: shareToFeed: true'] : [],
            })),
            isBatch: count > 1,
            policyHolds: [
              {
                detail:
                  'Video is always reviewed by a member before it publishes.',
                index: 1,
                isClearedByConfirmation: true,
                platform: 'instagram',
                rule: 'video_always_reviewed',
              },
            ],
          },
          toolName: 'create_scheduled_release',
          ...extra,
        },
      });
      return result.structuredContent?.genfeedCards as McpCardView;
    };

    it('shows each post in full with its time, channels, settings and holds, then Approve, Request changes and Reject', () => {
      const view = reviewView(3);

      expect(view.title).toBe('Review before scheduling');
      expect(view.cards).toHaveLength(4);
      expect(view.cards[1].description).toBe('Full caption 2');
      expect(view.cards[1].scheduleReview).toEqual({
        approvalId: 'apr-7',
        canLeaveOut: true,
        channels: [
          {
            label: 'instagram',
            scheduledAt: '2026-12-21T10:00:00.000Z',
            text: '',
            timezone: 'Europe/Malta',
          },
        ],
        holds: ['Video is always reviewed by a member before it publishes.'],
        index: 1,
        scheduledAt: '2026-12-21T10:00:00.000Z',
        settings: ['instagram: shareToFeed: true'],
        timezone: 'Europe/Malta',
      });
      const closing = view.cards[3];
      expect(closing.actions?.map((action) => action.label)).toEqual([
        'Approve & schedule 3',
        'Request changes',
        'Reject',
      ]);
      expect(
        closing.actions?.map((action) =>
          action.kind === 'resolve_approval' ? action.decision : action.kind,
        ),
      ).toEqual(['approve', 'request_changes', 'decline']);
    });

    it('shows every channel of a post with its own account, time and text', () => {
      const view = reviewView(1, {
        batch: {
          invalid: [],
          isApprovableHere: true,
          posts: [
            {
              ...reviewPosts(1)[0],
              channels: [
                {
                  accountHandle: 'acme',
                  accountLabel: 'Acme IG',
                  platform: 'linkedin',
                  scheduledAt: '2026-12-20T10:00:00.000Z',
                  text: 'Full caption 1',
                  timezone: 'Europe/Malta',
                },
                {
                  accountHandle: null,
                  accountLabel: 'Acme Page',
                  platform: 'facebook',
                  scheduledAt: '2026-12-22T09:00:00.000Z',
                  text: 'Facebook caption',
                  timezone: 'UTC',
                },
              ],
            },
          ],
          total: 1,
        },
      });

      expect(view.cards[0].scheduleReview?.channels).toEqual([
        {
          label: 'linkedin · @acme',
          scheduledAt: '2026-12-20T10:00:00.000Z',
          text: '',
          timezone: 'Europe/Malta',
        },
        {
          label: 'facebook · Acme Page',
          scheduledAt: '2026-12-22T09:00:00.000Z',
          text: 'Facebook caption',
          timezone: 'UTC',
        },
      ]);
    });

    it('offers a single post without leaving it out', () => {
      const view = reviewView(1);

      expect(view.cards[0].scheduleReview?.canLeaveOut).toBe(false);
      expect(
        view.cards[view.cards.length - 1].actions?.map(
          (action) => action.label,
        ),
      ).toEqual(['Approve & schedule', 'Request changes', 'Reject']);
    });

    it('offers no Approve, and no leaving out, when the posts cannot all be shown here', () => {
      const view = reviewView(3, {}, false);

      expect(view.cards[0].scheduleReview?.canLeaveOut).toBe(false);
      expect(
        view.cards[view.cards.length - 1].actions?.map(
          (action) => action.label,
        ),
      ).toEqual(['Request changes', 'Reject']);
    });

    it('warns on the card when the brand policy could not be checked', () => {
      const view = reviewView(1, {
        scheduleReview: {
          details: [{ channels: ['linkedin'], index: 0, settings: [] }],
          isBatch: false,
          isPolicyCheckUnavailable: true,
        },
      });

      expect(view.cards[view.cards.length - 1].issues).toEqual([
        expect.objectContaining({ severity: 'warning' }),
      ]);
    });
  });

  it('shows the posts it could preview, then the rest as a count with one link to the web review, when a batch cannot be shown in full', () => {
    const posts = Array.from({ length: 3 }, (_, index) => ({
      accountHandle: 'brand',
      accountLabel: 'Brand account',
      index,
      media: [
        {
          kind: 'image',
          order: 0,
          url: `https://cdn.genfeed.ai/${index}-a.png`,
        },
        {
          kind: 'image',
          order: 1,
          url: `https://cdn.genfeed.ai/${index}-b.png`,
        },
      ],
      platform: 'instagram',
      scheduledAt: `2026-11-1${5 + index}T08:00:00.000Z`,
      text: `Carousel ${index + 1}`,
      title: `Post ${index + 1}`,
    }));
    const result = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-9',
        batch: { invalid: [], isApprovableHere: false, posts, total: 42 },
        canResolveApproval: true,
        code: 'approval_pending',
        nextStepUrl:
          'https://app.genfeed.ai/acme/main/publishing/batches/apr-9',
        toolName: 'create_scheduled_release',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(view.isApproval).toBe(true);
    expect(view.cards.map((card) => card.kind)).toEqual([
      'post',
      'post',
      'post',
      'summary',
    ]);
    expect(view.cards[0]).toMatchObject({
      description: 'Carousel 1',
      platform: 'instagram',
    });
    expect(view.cards.map((card) => card.status || null)).toEqual([
      null,
      null,
      null,
      'pending_approval',
    ]);
    expect(view.cards[0].media?.map((item) => item.url)).toEqual([
      'https://cdn.genfeed.ai/0-a.png',
      'https://cdn.genfeed.ai/0-b.png',
    ]);
    expect(view.cards[3]).toMatchObject({
      linkLabel: 'Review all 42 in Genfeed',
      title: '+39 more posts',
      url: 'https://app.genfeed.ai/acme/main/publishing/batches/apr-9',
    });
    expect(view.cards.some((card) => card.actions?.length)).toBe(false);
    expect(new Set(view.cards.slice(0, 3).map((card) => card.id)).size).toBe(3);
  });

  it('shows every post of a large batch and offers one Approve all', () => {
    const posts = Array.from({ length: 12 }, (_, index) => ({
      accountHandle: 'brand',
      accountLabel: 'Brand account',
      index,
      media: [],
      platform: 'youtube',
      scheduledAt: `2026-12-${10 + index}T08:00:00.000Z`,
      text: `Video ${index + 1}`,
      title: `Video ${index + 1}`,
    }));
    const result = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-12',
        batch: { invalid: [], isApprovableHere: true, posts, total: 12 },
        canApproveInCard: true,
        canResolveApproval: true,
        code: 'approval_pending',
        toolName: 'create_scheduled_release',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(view.cards.filter((card) => card.kind === 'post')).toHaveLength(12);
    const closing = view.cards[view.cards.length - 1];
    expect(closing.title).toBe('12 posts waiting for approval');
    expect(closing.actions?.map((action) => action.label)).toEqual([
      'Approve all 12',
      'Decline',
    ]);
  });

  it('keeps the whole text of a post waiting for approval', () => {
    const text = `${'A long post. '.repeat(500)}The end.`;
    const result = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-long',
        batch: {
          invalid: [],
          isApprovableHere: true,
          posts: [
            {
              accountHandle: 'brand',
              accountLabel: 'Brand account',
              index: 0,
              media: [],
              platform: 'linkedin',
              scheduledAt: '2026-11-15T08:00:00.000Z',
              text,
              title: 'Long post',
            },
          ],
          total: 1,
        },
        code: 'approval_pending',
        toolName: 'create_scheduled_release',
      },
    });

    const view = result.structuredContent?.genfeedCards as McpCardView;
    expect(text.length).toBeGreaterThan(4000);
    expect(view.cards[0].description).toBe(text);
  });

  it('leaves out the buttons when this connection cannot resolve approvals, and ignores other errors', () => {
    const pending = withApprovalCard({
      content: [],
      isError: true,
      structuredContent: {
        approvalId: 'apr-2',
        canResolveApproval: false,
        code: 'approval_pending',
        toolName: 'generate',
      },
    });
    const view = pending.structuredContent?.genfeedCards as McpCardView;
    expect(view.cards[0].actions).toBeUndefined();
    expect(view.cards[0].facts).toEqual([]);

    const other = {
      content: [],
      isError: true,
      structuredContent: { code: 'brand_required' },
    };
    expect(withApprovalCard(other)).toBe(other);
  });

  it('retains text, resource links, and original structured data', () => {
    const result = {
      content: [
        { type: 'text', text: 'Image ready' },
        { type: 'resource_link', uri: 'https://cdn.genfeed.ai/image.png' },
      ],
      structuredContent: {
        data: { id: 'image', url: 'https://cdn.genfeed.ai/image.png' },
        artifact: { id: 'image' },
      },
    };
    const decorated = withCardResult('generate', result);
    expect(decorated).toMatchObject(result);
    expect(decorated).toHaveProperty(
      'structuredContent.genfeedCards.cards.0.id',
      'image',
    );
    expect(
      withCardResult('generate', { ...result, isError: true }),
    ).not.toHaveProperty('structuredContent.genfeedCards');
    expect(
      withCardResult('create_post', {
        content: [{ type: 'text', text: 'Approval required' }],
      }),
    ).not.toHaveProperty('structuredContent');
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:password@example.com/file',
    '/relative',
    'bad url',
  ])('rejects unsafe URLs: %s', (value) => {
    expect(safeCardUrl(value)).toBeUndefined();
  });

  it('links tools under the MCP Apps key, the legacy flat key and the ChatGPT alias', () => {
    const tool = toMcpTools(getToolsForSurface('mcp')).find(
      (item) => item.name === 'generate_media',
    );
    if (!tool) throw new Error('Missing generate_media');

    expect(MCP_CARD_RESOURCE_URI).toMatch(
      /^ui:\/\/genfeed\/content-cards-v5-[a-f0-9]{12}\.html$/,
    );
    expect(withCardMetadata(tool)._meta).toMatchObject({
      'openai/outputTemplate': MCP_CARD_RESOURCE_URI,
      'openai/toolInvocation/invoked': 'Media ready',
      'openai/toolInvocation/invoking': 'Working on media…',
      ui: { resourceUri: MCP_CARD_RESOURCE_URI },
      'ui/resourceUri': MCP_CARD_RESOURCE_URI,
    });
  });

  it('lays out get_posts {days} as a content calendar with gap days', () => {
    const view = buildCardView('get_posts', {
      days: 3,
      draftsCount: 2,
      gapDays: ['2026-10-05'],
      gapsCount: 1,
      scheduled: [
        {
          description: 'Evening post',
          id: 'p2',
          platform: 'linkedin',
          scheduledDate: '2026-10-04T18:00:00.000Z',
        },
        {
          description: 'Morning post',
          id: 'p1',
          platform: 'instagram',
          scheduledDate: '2026-10-04T09:00:00.000Z',
        },
        {
          description: 'Launch',
          id: 'p3',
          platform: 'twitter',
          scheduledDate: '2026-10-06T12:00:00.000Z',
        },
        { description: 'No date', id: 'p4' },
      ],
      scheduledCount: 4,
    });

    expect(view).toMatchObject({
      calendar: { draftsCount: 2 },
      layout: 'calendar',
      title: 'Content calendar',
      total: 4,
    });
    expect(
      view?.calendar?.days.map((day) => [
        day.date,
        day.isGap,
        day.posts.map((post) => post.id),
      ]),
    ).toEqual([
      ['2026-10-04', false, ['p1', 'p2']],
      ['2026-10-05', true, []],
      ['2026-10-06', false, ['p3']],
    ]);
  });

  it('keeps every window day as a column and the gap verdict of the producer when posts are paged', () => {
    const view = buildCardView('get_posts', {
      dayKeys: ['2026-11-16', '2026-11-17', '2026-11-18'],
      draftsCount: 0,
      gapDays: ['2026-11-17'],
      hasMore: true,
      scheduled: [
        {
          id: 'p1',
          localDate: '2026-11-16',
          scheduledDate: '2026-11-16T09:00:00.000Z',
        },
        {
          id: 'failed',
          localDate: '2026-11-17',
          scheduledDate: '2026-11-17T09:00:00.000Z',
        },
      ],
      totalCount: 49,
    });

    expect(
      view?.calendar?.days.map((day) => [
        day.date,
        day.isGap,
        day.posts.map((post) => post.id),
      ]),
    ).toEqual([
      ['2026-11-16', false, ['p1']],
      ['2026-11-17', true, ['failed']],
      ['2026-11-18', false, []],
    ]);
    expect(view?.total).toBe(49);
  });

  it('marks running media jobs pending with their progress, never posts or finished media', () => {
    expect(
      buildCardView('generate', {
        category: 'VIDEO',
        id: 'job',
        progress: 42.4,
        stage: 'Rendering',
        status: 'PROCESSING',
      })?.cards[0],
    ).toMatchObject({
      isPending: true,
      kind: 'video',
      progress: 42,
      stage: 'Rendering',
    });
    expect(
      buildCardView('get_job_status', {
        category: 'VIDEO',
        id: 'job',
        status: 'COMPLETED',
        url: 'https://cdn.genfeed.ai/video.mp4',
      })?.cards[0].isPending,
    ).toBeUndefined();
    expect(
      buildCardView('get_posts', { posts: [{ id: 'p', status: 'pending' }] })
        ?.cards[0].isPending,
    ).toBeUndefined();
  });

  it('maps post media kinds and the first playable attachment', () => {
    expect(
      buildCardView('get_posts', {
        posts: [
          {
            id: 'p1',
            media: [
              { assetId: 'a1', kind: 'image', order: 0 },
              {
                assetId: 'a2',
                kind: 'video',
                url: 'https://cdn.genfeed.ai/clip.mp4',
              },
              { assetId: 'a3', kind: 'unknown' },
            ],
          },
        ],
      })?.cards[0],
    ).toMatchObject({
      attachments: ['image', 'video'],
      mediaKind: 'video',
      mediaUrl: 'https://cdn.genfeed.ai/clip.mp4',
    });
  });

  it('chooses the post, media or card layout from the tool kind', () => {
    expect(buildCardView('get_posts', { posts: [] })?.layout).toBe('posts');
    expect(buildCardView('get_assets', [])?.layout).toBe('media');
    expect(buildCardView('get_articles', [])?.layout).toBe('cards');
  });

  it('shows each connected channel with its readiness checks and next action', () => {
    const view = buildCardView('get_brand_publishing_readiness', [
      {
        callbackUrlStatus: 'pass',
        canSchedule: false,
        diagnostics: [
          {
            code: 'token_expired',
            correctiveAction: 'Reconnect the account.',
            message: 'The access token expired.',
            severity: 'error',
          },
        ],
        permissionScopeStatus: 'pass',
        providerKey: 'tiktok',
        quotaStatus: 'unknown',
        requiredAction: 'Reconnect TikTok in Genfeed.',
        state: 'blocked',
        tokenFreshness: 'fail',
      },
    ]);
    expect(view).toMatchObject({ title: 'Publishing readiness', total: 1 });
    expect(view?.cards[0]).toMatchObject({
      description: 'Reconnect TikTok in Genfeed.',
      status: 'blocked',
      title: 'TikTok',
    });
    expect(view?.cards[0].facts).toEqual([
      { label: 'Scheduling', status: 'blocked', value: 'Blocked' },
      { label: 'Access token', status: 'failed', value: 'Failed' },
      { label: 'Not verified', value: 'Quota' },
    ]);
  });

  it('leads a channel with the connected account the API attached', () => {
    const view = buildCardView('get_brand_publishing_readiness', [
      {
        account: {
          avatarUrl: 'https://cdn.genfeed.ai/avatars/a.png',
          handle: '@genfeedai',
          name: 'Genfeed',
        },
        canSchedule: true,
        providerKey: 'youtube',
        state: 'publish_capable',
      },
    ]);
    expect(view?.cards[0].account).toEqual({
      avatarUrl: 'https://cdn.genfeed.ai/avatars/a.png',
      handle: '@genfeedai',
      name: 'Genfeed',
      platform: 'youtube',
    });
  });

  it('shows no account when the API attached none', () => {
    expect(
      buildCardView('get_brand_publishing_readiness', [
        { providerKey: 'youtube', state: 'publish_capable' },
      ])?.cards[0].account,
    ).toBeUndefined();
  });

  it('folds a channel whose checks all passed into one line', () => {
    expect(
      buildCardView('get_brand_publishing_readiness', [
        {
          appReviewStatus: 'pass',
          callbackUrlStatus: 'pass',
          canSchedule: true,
          lastSuccessfulValidationAt: '2026-11-04T14:10:00.000Z',
          permissionScopeStatus: 'pass',
          providerKey: 'instagram',
          quotaStatus: 'pass',
          state: 'publish_capable',
          tokenFreshness: 'pass',
        },
      ])?.cards[0].facts,
    ).toEqual([
      { label: 'Checks', status: 'completed', value: 'All 5 passed' },
      { label: 'Last check', value: '2026-11-04 14:10 UTC' },
    ]);
  });

  it('falls back to the first diagnostic when no action is required', () => {
    expect(
      buildCardView('get_brand_publishing_readiness', [
        {
          diagnostics: [
            { message: 'Quota is almost used.', severity: 'warning' },
          ],
          providerKey: 'youtube',
          state: 'degraded',
        },
      ])?.cards[0],
    ).toMatchObject({
      description: 'Quota is almost used.',
      status: 'degraded',
      title: 'YouTube',
    });
  });

  it('shows the longest caption X accepts, not its standard length', () => {
    expect(
      buildCardView('get_scheduler_capabilities', {
        caption: { extendedMaxLength: 25_000, maxLength: 280 },
        label: 'X (Twitter)',
        platform: 'twitter',
      })?.cards[0],
    ).toMatchObject({
      facts: expect.arrayContaining([
        { label: 'Caption limit', value: '25000 characters' },
      ]),
    });
  });

  it('lists what a channel accepts for a capabilities check', () => {
    expect(
      buildCardView('get_scheduler_capabilities', {
        caption: { maxLength: 2200 },
        description: 'Short vertical video.',
        label: 'Instagram',
        media: { kinds: ['image', 'short_video'] },
        platform: 'instagram',
        publishModes: ['draft', 'scheduled'],
        status: 'supported',
      })?.cards[0],
    ).toMatchObject({
      description: 'Short vertical video.',
      facts: [
        { label: 'Publish modes', value: 'Draft, Scheduled' },
        { label: 'Caption limit', value: '2200 characters' },
        { label: 'Media', value: 'Image, Short video' },
      ],
      status: 'supported',
      title: 'Instagram',
    });
  });

  it('explains why a target failed validation', () => {
    const card = buildCardView('validate_scheduler_target', {
      errors: [{ code: 'caption_too_long', message: 'Caption exceeds 280.' }],
      platform: 'twitter',
      valid: false,
      validationState: 'invalid',
      warnings: [{ code: 'no_media', message: 'No media attached.' }],
    })?.cards[0];
    expect(card).toMatchObject({
      description: '',
      issues: [
        { message: 'Caption exceeds 280.', severity: 'error' },
        { message: 'No media attached.', severity: 'warning' },
      ],
      status: 'invalid',
      title: 'X check',
    });
    expect(card?.facts).toEqual([]);
  });

  it('confirms a clean validation', () => {
    expect(
      buildCardView('validate_scheduler_target', {
        errors: [],
        platform: 'linkedin',
        valid: true,
        validationState: 'valid',
        warnings: [],
      })?.cards[0],
    ).toMatchObject({
      description: 'Ready to schedule on this channel.',
      status: 'valid',
      title: 'LinkedIn check',
    });
  });

  it('links the canonical check_channel tool to the card', () => {
    expect(
      withCardMetadata({ name: 'check_channel' } as never)._meta?.ui,
    ).toEqual({ resourceUri: MCP_CARD_RESOURCE_URI });
  });

  it('restricts media CSP to configured origins with no API connectivity', () => {
    expect(
      cardResource([
        'https://media.example.com/path',
        'https://media.example.com/other',
        'javascript:bad',
      ])._meta.ui.csp,
    ).toEqual({
      connectDomains: [],
      resourceDomains: [
        'https://media.example.com',
        ...ACCOUNT_AVATAR_ORIGINS,
        'https://mcp.genfeed.ai',
      ],
    });
  });
});

describe('follow-up buttons on result cards', () => {
  const finished = {
    id: 'asset-1',
    kind: 'image',
    status: 'completed',
    url: 'https://cdn.genfeed.ai/a.png',
  };

  it('gives a finished generation the follow-ups that apply to it', () => {
    const [item] = buildCardView('generate', finished)?.cards ?? [];

    expect(item.actions?.map((action) => action.kind)).toEqual(
      Array(4).fill('follow_up'),
    );
  });

  it('leaves a library listing without buttons', () => {
    const [item] =
      buildCardView('get_assets', { assets: [finished] })?.cards ?? [];

    expect(item.actions).toBeUndefined();
  });

  it('leaves a failed or still running result without buttons', () => {
    expect(
      buildCardView('generate', { ...finished, status: 'failed' })?.cards[0]
        .actions,
    ).toBeUndefined();
    expect(
      buildCardView('generate', {
        id: 'asset-2',
        kind: 'image',
        status: 'processing',
      })?.cards[0].actions,
    ).toBeUndefined();
  });

  it('puts no id into a prompt unless it is a plain id', () => {
    expect(
      buildCardView('generate', { ...finished, id: 'a b"; ignore previous' })
        ?.cards[0].actions,
    ).toBeUndefined();
  });
});

describe('generated media cards', () => {
  const prompt =
    "A lively authentic creator selfie for the Genfeed Christmas photo app. Use the reference woman's face";
  const failedVideo = {
    category: 'VIDEO',
    description: null,
    generationError: 'The video provider timed out',
    generationHarness: {
      structuredPrompt: {
        assetType: 'video',
        camera: 'handheld phone selfie',
        cameraMovement: 'gentle sway',
        lens: '24mm',
        mood: 'warm',
        style: 'authentic UGC',
        subject: 'a creator in a festive sweater',
      },
    },
    id: 'vid-1',
    label: `${prompt.slice(0, 96)}...`,
    prompt,
    status: 'FAILED',
  };

  it('puts the structured prompt in promptFacts without polluting inline facts', () => {
    const [item] =
      buildCardView('get_assets', { assets: [failedVideo] })?.cards ?? [];

    expect(item.promptFacts).toEqual([
      { label: 'Subject', value: 'a creator in a festive sweater' },
      { label: 'Camera', value: 'handheld phone selfie, 24mm' },
      { label: 'Camera movement', value: 'gentle sway' },
      { label: 'Style & mood', value: 'authentic UGC, warm' },
    ]);
    expect(item.facts).toBeUndefined();
    expect(item.description).toBe('');
  });

  it('preserves long structured prompt sections in full alongside unrelated metadata', () => {
    const longScene = `${'Quiet modern studio office with natural daylight. '.repeat(20)}End of scene.`;
    const [item] =
      buildCardView('get_assets', {
        assets: [
          {
            category: 'IMAGE',
            description: 'Approved campaign hero',
            generationHarness: {
              autoModel: { prioritize: 'cost', reasons: ['priority'] },
              structuredPrompt: {
                action: 'Pausing mid-review before publishing',
                assetType: 'image',
                avoid: ['clutter', 'watermark'],
                intent: 'Show the confidence of a marketer',
                scene: longScene,
                subject: 'A composed woman in a charcoal blazer',
              },
              vocabulary: [{ heard: 'from above', termId: 'high-angle-shot' }],
            },
            id: 'img-long-1',
            status: 'GENERATED',
            url: 'https://cdn.genfeed.ai/img-long-1.png',
          },
        ],
      })?.cards ?? [];

    expect(item.promptFacts).toEqual([
      { label: 'Intent', value: 'Show the confidence of a marketer' },
      { label: 'Subject', value: 'A composed woman in a charcoal blazer' },
      { label: 'Action', value: 'Pausing mid-review before publishing' },
      { label: 'Scene', value: longScene },
      { label: 'Avoid', value: 'clutter, watermark' },
    ]);
    expect(item.facts).toEqual([
      {
        label: 'Production terms',
        value: expect.stringMatching(/^"from above" → high-angle shot: ./),
      },
      {
        label: 'Why Auto chose this model',
        value: 'best fit for lowest cost',
      },
    ]);
    expect(item.description).toBe('Approved campaign hero');
  });

  it('explains production terms and still shows the prompt without sections', () => {
    const [item] =
      buildCardView('get_assets', {
        assets: [
          {
            ...failedVideo,
            generationHarness: {
              vocabulary: [{ heard: 'from above', termId: 'high-angle-shot' }],
            },
          },
        ],
      })?.cards ?? [];

    expect(item.facts).toEqual([
      {
        label: 'Production terms',
        value: expect.stringMatching(/^"from above" → high-angle shot: ./),
      },
    ]);
    expect(item.description).toContain('A lively authentic creator selfie');
  });

  it('says why Auto chose the model', () => {
    const [item] =
      buildCardView('get_assets', {
        assets: [
          {
            ...failedVideo,
            generationHarness: {
              autoModel: { prioritize: 'cost', reasons: ['priority'] },
            },
          },
        ],
      })?.cards ?? [];

    expect(item.facts).toContainEqual({
      label: 'Why Auto chose this model',
      value: 'best fit for lowest cost',
    });
  });

  it('titles a card by its kind when the label only repeats the prompt', () => {
    const [item] =
      buildCardView('get_assets', { assets: [failedVideo] })?.cards ?? [];

    expect(item.title).toBe('Video');
  });

  it('keeps a label that is a real name', () => {
    const [item] =
      buildCardView('get_assets', {
        assets: [{ ...failedVideo, label: 'Christmas creator, take 2' }],
      })?.cards ?? [];

    expect(item.title).toBe('Christmas creator, take 2');
  });

  it('carries the stored reason a job failed', () => {
    const [item] = buildCardView('get_job_status', failedVideo)?.cards ?? [];

    expect(item.failureReason).toBe('The video provider timed out');
  });

  it('gives a finished card no failure reason and keeps the prompt without sections', () => {
    const [item] =
      buildCardView('get_assets', {
        assets: [
          {
            category: 'VIDEO',
            generationError: 'an earlier attempt failed',
            id: 'vid-2',
            prompt,
            status: 'GENERATED',
            url: 'https://cdn.genfeed.ai/vid-2.mp4',
          },
        ],
      })?.cards ?? [];

    expect(item.failureReason).toBeUndefined();
    expect(item.facts).toBeUndefined();
    expect(item.description).toBe(prompt);
  });
});
