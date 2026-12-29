import { findProductionVocabularyTerm } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import { dataToolResult, toolDataText } from '@mcp/ui/card-text';

const ID = '3f2b8c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

describe('generation notice', () => {
  it.each(['generate', 'generate_media'])(
    'says which character pictures %s did not send',
    (tool) => {
      const notice =
        'The model takes 2 reference images here, so 2 of 3 pictures of @anna were sent.';
      const shown = toolDataText(
        { id: ID, kind: 'image', notice, status: 'processing' },
        tool,
      );

      expect(shown.split(notice)).toHaveLength(2);
    },
  );
});

describe('visual code catalog text', () => {
  const available = {
    creditsPerSecond: 0.4,
    defaultModelKey: 'vendor/model-a',
    defaultSettings: {
      durationFrames: 150,
      fps: 30,
      height: 1080,
      width: 1920,
    },
    isAvailable: true,
    limits: {
      allowedFps: [24, 30],
      maxDurationSeconds: 60,
      maxHeight: 1920,
      maxPixels: 2_073_600,
      maxWidth: 1920,
    },
    models: [
      {
        inputCost: 3,
        isAvailable: true,
        key: 'vendor/model-a',
        label: 'Model A',
        outputCost: 15,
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
  };

  it('says only that rendering is off, and what to do instead', () => {
    const data = {
      ...available,
      isAvailable: false,
      unavailableReason: 'visual_code_renderer_unavailable',
    };
    const result = dataToolResult(data, { name: 'get_visual_code_catalog' });
    expect(result.content[0].text).toBe(
      [
        'Get Visual Code Catalog',
        '',
        'The renderer is offline, so nothing can be rendered right now.',
        'Rendering: Unavailable',
        'Next: try again later, or ask for a generated image or video instead.',
      ].join('\n'),
    );
    expect(result.structuredContent.data).toBe(data);
  });

  it('does not suggest waiting when the renderer is set up wrong', () => {
    const text = toolDataText(
      {
        ...available,
        isAvailable: false,
        unavailableReason: 'visual_code_renderer_configuration_invalid',
      },
      'get_visual_code_catalog',
    );
    expect(text).toContain('Next: ask for a generated image or video instead.');
    expect(text).not.toMatch(/later|Model A|1920|configuration_invalid/);
  });

  it('lists what can be rendered, its limits and the next step', () => {
    const result = dataToolResult(available, {
      name: 'get_visual_code_catalog',
    });
    expect(result.content[0].text).toBe(
      [
        'Get Visual Code Catalog',
        '',
        'Credits per second of rendering: 0.4',
        'Rendering: Available',
        'Default model: Model A',
        'Models: Model A',
        'Unavailable models: 1 of 2',
        'Largest size: 1920 × 1920',
        'Most pixels per frame: 2,073,600',
        'Longest video: 60s',
        'Frame rates: 24, 30 fps',
        'Formats: MP4, PNG',
        'Next: ask for a quote with the size, length and format you want. It shows the cost before anything renders.',
      ].join('\n'),
    );
    expect(result.structuredContent.data).toBe(available);
  });
});

describe('tool result text', () => {
  it('names what was found and hides ids, cursors and secrets', () => {
    const data = {
      brands: [
        {
          credentials: [{ accessToken: 'secret' }],
          id: 'brand-private',
          isActive: true,
          name: 'Acme',
          organizationId: 'org-private',
        },
      ],
      nextCursor: 'cursor-private',
    };
    const result = dataToolResult(data);
    expect(result.structuredContent.data).toBe(data);
    expect(result.content[0].text).toBe('- Acme · Active: Yes');
  });

  it.each([
    ['an empty list', [], 'result', 'None found.'],
    ['an empty list field', { brands: [] }, 'result', 'None found.'],
    ['a card with no entries', { posts: [] }, 'get_posts', 'None found.'],
    ['nothing', null, 'result', 'No additional details returned.'],
    ['an empty object', {}, 'result', 'No additional details returned.'],
  ])('is plain about %s', (_case, data, name, expected) => {
    expect(toolDataText(data, name)).toBe(expected);
  });

  it('does not call a result empty because its card found no entry', () => {
    const text = toolDataText([{ label: 'Acme' }], 'get_brands');
    expect(text).toContain('Acme');
    expect(text).not.toContain('None found');
  });

  it('keeps a failure and its message, and invents no success', () => {
    const text = toolDataText({ message: 'Try again.', status: 'FAILED' });
    expect(text).toBe('Try again.\nStatus: Failed');
  });

  it('says when a cost is not known', () => {
    expect(toolDataText({ cost: { credits: null }, isAvailable: false })).toBe(
      'Cost credits: Unavailable\nAvailable: No',
    );
  });

  it('reads a TikTok Inbox receipt as delivered, not published', () => {
    const text = toolDataText({
      isProviderDraft: true,
      label: 'Launch clip',
      platform: 'tiktok',
      state: 'published',
      status: 'public',
    });
    expect(text).toContain('Status: Delivered to TikTok Inbox');
    expect(text).not.toMatch(/published|public/i);
  });

  it('says a DEV draft waits on the provider and opens its draft link', () => {
    const text = toolDataText({
      draftUrl: 'https://dev.to/brand/a-title-temp-slug-123',
      isProviderDraft: true,
      label: 'A title',
      platform: 'devto',
      state: 'draft',
    });
    expect(text).toContain('Status: Draft on Dev.to, not published');
    expect(text).toContain('https://dev.to/brand/a-title-temp-slug-123');
  });

  it('shows validity and token health without auth material', () => {
    const text = toolDataText({
      accessToken: 'secret',
      authToken: 'secret',
      external_id: 'opaque',
      isValid: false,
      result: { name: 'Example', organizationId: 'private' },
      tokenFreshness: 'pass',
    });
    expect(text).toContain('Valid: No');
    expect(text).toContain('Token freshness: Pass');
    expect(text).not.toMatch(/secret|opaque|private/);
  });

  it('links an authorization once, whole, and by name', () => {
    const authorizationUrl = `https://example.com/oauth?state=${'x'.repeat(4000)}`;
    expect(toolDataText({ authorizationUrl, id: 'private' })).toBe(
      `[Open authorization](${authorizationUrl})`,
    );
  });

  it('shows every change an approval is asked for', () => {
    const text = toolDataText({
      action: 'brand_update',
      confirmWith: 'Call again with the confirmation.',
      preview: {
        brand: { id: ID, label: 'Acme' },
        changes: {
          description: { from: null, to: 'Running shoes' },
          label: { from: 'Acme', to: 'Acme Two' },
        },
      },
    });
    expect(text).toContain('Confirm with: Call again with the confirmation.');
    expect(text).toContain('label: Acme → Acme Two');
    expect(text).toContain('description: empty → Running shoes');
    expect(text).not.toContain(ID);
  });

  it('keeps the figures of an ad entry, with exact rates', () => {
    expect(
      toolDataText([
        {
          actions: [{ type: 'click', value: 3 }],
          campaignId: 'c-private',
          campaignName: 'Winter',
          ctr: 0.0123,
          currency: 'EUR',
          spend: 12.3456,
        },
      ]),
    ).toBe(
      '- Winter · Actions: Click: value 3 · CTR: 0.0123 · Currency: EUR · Spend: 12.3456',
    );
  });

  it('keeps names and slugs the next call takes as they are written', () => {
    const text = toolDataText({
      skills: ['image-gen-pro'],
      vanityName: 'in/acme',
    });
    expect(text).toContain('image-gen-pro');
    expect(text).toContain('in/acme');
  });

  it('gives requested content in full', () => {
    const transcript = 'Spoken words {as said}. '.repeat(600).trim();
    expect(toolDataText({ transcript })).toContain(transcript);
    const description = 'Post copy. '.repeat(200).trim();
    expect(
      toolDataText([{ description, label: 'Launch' }], 'get_posts'),
    ).toContain(description);
  });

  it('shortens long lists and says how many entries are left out', () => {
    const text = toolDataText(
      Array.from({ length: 200 }, (_, index) => ({
        content: '😀 long paragraph '.repeat(100),
        name: `Row ${index}`,
      })),
    );
    expect(text.length).toBeLessThan(17_000);
    expect(text).toMatch(
      /\d+ more not listed; narrow the request to see them\.$/,
    );
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
  });

  it('lists the models a generation call takes by key', () => {
    expect(
      toolDataText(
        { models: [{ key: 'vendor/model-a', label: 'Model A' }], settings: {} },
        'get_generation_options',
      ),
    ).toContain('Models: Model A (vendor/model-a)');
  });

  it("gives a channel's problem with its fix", () => {
    expect(
      toolDataText(
        [
          {
            canSchedule: false,
            diagnostics: [
              {
                correctiveAction: 'Reconnect the account',
                message: 'Token expired',
                severity: 'error',
              },
            ],
            providerKey: 'twitter',
            state: 'blocked',
          },
        ],
        'get_brand_publishing_readiness',
      ),
    ).toContain('- Token expired. Reconnect the account.');
  });

  it("gives the brand's writing rules in full", () => {
    const rules = 'Never shout.\n'.repeat(800).trim();
    const text = toolDataText(
      {
        brandName: 'Acme',
        layers: { voice: { tone: 'calm' } },
        memories: [{ summary: 'Prefers short posts' }],
        writingRules: { status: 'ready', text: rules },
      },
      'get_brand_context',
    );
    expect(text).toContain(rules);
    expect(text).toContain('Voice tone: Calm');
    expect(text).toContain('- Prefers short posts');
  });

  it('adds the prompt receipt once, below the result', () => {
    const prompt = 'A calm studio portrait, soft light';
    const result = dataToolResult({
      generationHarness: {
        appliedPacks: [{ id: 'brand-voice', version: '1.2.0' }],
        brandId: 'brand-private',
        enhancedPrompt: prompt,
        originalPrompt: 'portrait',
        source: 'brand',
        status: 'applied',
      },
      status: 'PROCESSING',
    });
    const { text } = result.content[0];
    expect(text).toContain('Status: Processing');
    expect(text.split(prompt)).toHaveLength(2);
    expect(text).not.toContain('private');
  });

  it('explains each production term once', () => {
    const termIds = ['dolly-in', 'close-up', 'pan', 'tilt', 'whip-pan'];
    const result = dataToolResult(
      {
        generationHarness: {
          appliedPacks: [],
          enhancedPrompt: 'A portrait, dolly in to a close-up.',
          originalPrompt: 'move closer to the face',
          source: 'brand',
          status: 'applied',
          vocabulary: termIds.map((termId) => ({
            category: 'camera-movement',
            source: 'enhanced',
            term: termId,
            termId,
            ...(termId === 'dolly-in' ? { heard: 'move closer' } : {}),
          })),
        },
        id: ID,
        kind: 'image',
        status: 'PROCESSING',
      },
      { name: 'get_job_status' },
    );
    const { text } = result.content[0];
    expect(text.split('"move closer" → ')).toHaveLength(2);
    for (const termId of termIds) {
      const definition = findProductionVocabularyTerm(termId)?.definition;
      expect(definition).toBeTruthy();
      expect(text.split(String(definition))).toHaveLength(2);
    }
  });

  it('keeps structured prompt sections in text output without repeating receipt blocks', () => {
    const structuredPrompt = {
      action: 'Pausing mid-review',
      assetType: 'image',
      intent: 'Show marketer confidence',
      subject: 'A composed woman in a charcoal blazer',
    };
    const withoutReceipt = toolDataText(
      {
        assets: [
          {
            category: 'IMAGE',
            generationHarness: { structuredPrompt },
            id: ID,
            status: 'GENERATED',
            url: 'https://cdn.genfeed.ai/marketer.png',
          },
        ],
      },
      'get_assets',
    );
    expect(withoutReceipt).toContain('Intent: Show marketer confidence');
    expect(withoutReceipt).toContain(
      'Subject: A composed woman in a charcoal blazer',
    );

    const withReceipt = dataToolResult(
      {
        category: 'IMAGE',
        generationHarness: {
          enhancedPrompt: 'A composed woman in a charcoal blazer',
          status: 'applied',
          structuredPrompt,
        },
        id: ID,
        status: 'GENERATED',
        url: 'https://cdn.genfeed.ai/marketer.png',
      },
      { name: 'get_job_status' },
    ).content[0].text;
    expect(withReceipt.split('Show marketer confidence')).toHaveLength(2);
  });
});
